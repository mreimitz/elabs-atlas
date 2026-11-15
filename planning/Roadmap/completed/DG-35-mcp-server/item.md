---
type: "Roadmap Item"
title: "Atlas MCP server: /mcp on the dev server — workspace, spec, compose, catalog, render tools; resources; prompts; skill"
description: "Atlas MCP server: /mcp on the dev server — workspace, spec, compose, catalog, render tools; resources; prompts; skill"
tags: ["roadmap","DG-35","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
release: "R1 (slimmed 2026-09-27 — see the R1 scope box)"
effort: "L (4 days)"
depends_on: ["DG-21","DG-22"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §11, V14"
---


# DG-35 Atlas MCP server

> **R1 scope (binding; orchestrator, 2026-09-27, from `docs/2026-09-27-success-plan.md` §3.3 — "Kept: workspace, spec, compose, catalog tools + `author-diagram` prompt + skill. Cut: render/present bridge (later), resources").** Where this box and the text below disagree, this box wins.
>
> - **Build:** steps 1, 3, 4, 5, the prompts half of step 6 (`author-diagram` only), step 8 (README + skill), step 9 (proof, adapted below), step 10. **12 tools:** `workspace_tree diagram_read diagram_write diagram_create diagram_move diagram_trash spec_validate spec_compile spec_schema compose_set compose_add_nodes compose_add_flows`.
> - **Step 2 is half done:** `server/local-guard.mjs` and its `/api/workspace` mount landed on `diagram/atlas-integrate` in `aaead782` (verified: foreign `Host` and foreign `Origin` → 403, same-origin page and header-less tool → 200). Do not re-take the file. Mount `refuseNonLocal` first in `/mcp` (`http.mjs` already does it) and prove the 403s on `/mcp`.
> - **Cut — do not build, do not take from the reference:** step 7 entirely (`tab-bridge.mjs`, `tools/render.mjs`, `diagram_open`, `diagram_render`, `story_present`, `POST /render-result`, `events.send`, `MAX_RENDER_BYTES`, `onServerEvent` in `live-reload.ts`, `src/workspace/tab-requests.ts`, the `useTabRequests()` line); `server/mcp/resources.mjs` and every `resources/*` Check; `mcp/prompts/write-story.md` (DG-31 ships a `story:` version). `touches` shrinks accordingly: no `live-reload.ts`, `tab-requests.ts`, `diagram-shell.tsx`, `render.mjs`, `resources.mjs`, `tab-bridge.mjs`, `write-story.md`.
> - **Capabilities** become `{ tools: {}, prompts: {} }` (no `resources`); the handler keeps answering `resources/list` with `{ resources: [] }` from an empty stub (`ctx.resources = { list: async () => [], read: async () => null }`) so a client that asks anyway gets an empty list.
> - **`author-diagram.md` changes with the cut:** the loop is tree → icons → `spec_validate` → create, or write with `base` → **the user looks at the open Atlas tab** (DG-21's live reload shows every write) → `compose_*` fixes. No `diagram_render`, no `write-story` mention. Keep the v0 cheat-sheet and the rules. Same for the skill: 12 tools, no "render without a visible tab" line.
> - **Connect strings:** DG-23 (Home) now runs in week 5, after this item, so **this item's `mcp/README.md` is the source** and DG-23's `connect-info.ts` will copy it — do not create anything under `src/home/`. Claude Code line as below. **Claude Desktop (orchestrator ruling):** its config file starts local commands, so the README shows the `mcp-remote` block as the one form (`npx -y mcp-remote http://localhost:5180/mcp`), with one line saying it is not verified yet. Prompts list: `author-diagram` now, `fill-catalog` once DG-24 lands.
> - **Step 9 proof, adapted:** the same session without `diagram_render`/`write-story`/`story_present`: draft with one deliberate mistake → `spec_validate` error with line and col → fix → `diagram_create proof/retail.yaml` → one `compose_set` fix → open `#d/proof/retail.yaml` in your own browser tab on your port and save the screenshot as `docs/findings/DG-35-proof.png` → trash `proof/`.
> - **Acceptance:** the builder lines stand minus the render line. The "Maintainer" block is dropped (the maintainer accepts only DG-20 and the R1 tour); a real Claude Code session is the orchestrator's check at the wave gate, not the builder's. **Never run `claude mcp add`** or touch any config outside the repo.
> - **Local mode (policy N2)** ends your gate: from your dev server, open Home, open a diagram, press `E`, edit, save, present, export — all still work.

Read first: `docs/verified-apis.md` → **Atlas wave 1 — server, MCP, catalog (DG-35, DG-24)**, all of it (it records every measurement this item relies on); then `packages/cli/lib/mcp.mjs` and `mcp-http.mjs` for the pattern only. **No SDK dependency, no dependency at all.**

**Order.** DG-21 and DG-22 are merged before this item starts: the tab bridge (step 7) opens documents through DG-22's routes. Wave 1 runs DG-35 → DG-24 → DG-25 as one lane; DG-23 (Home) runs in parallel and owns `src/home/connect-info.ts` (`ATLAS_MCP_URL`, `ATLAS_MCP_NAME`, `CLAUDE_CODE_COMMAND`, `CLAUDE_DESKTOP_CONFIG`, `ATLAS_PROMPTS`), whose strings this item's README repeats verbatim (step 8). **This item edits nothing under `src/home/`**; it may import `connect-info.ts`, never change it. Catalog tools, the `atlas://catalog/<vendor>` resource and the `fill-catalog` prompt are DG-24's; this item only leaves the registries for them.

**The reference code.** Every file below exists on branch `diagram/harden-w1-mcp` (tip `c43d185d`), which has `diagram/atlas-integrate` 9581961f merged in, so `git diff 9581961f c43d185d -- <path>` is exactly this item's change to a file. For each step, take the step's files with `git checkout c43d185d -- <path>` — **but** when `git diff 9581961f HEAD -- <path>` is not empty (DG-22 or another fix changed the file since), apply `git diff 9581961f c43d185d -- <path>` by hand instead. The reference's `app.tsx` and `shell/sidebar-nav.tsx` edits are v1 wiring that DG-22 replaces: never take them; step 7 says what to add in DG-22's shell, by hand. `src/catalog/catalog-service.ts`, `nearest-name.ts`, `validate.ts` and `issues.ts` on that branch are DG-24's: do not take them. Run every Check. Do not redesign.

**Ports.** The maintainer's app runs on :5180 — never start, stop or call it. Run your own dev server from `apps/diagram` on the port the orchestrator gives you: `pnpm exec vite --port <PORT> --strictPort`. Every probe below reads `ATLAS=http://localhost:<PORT>`. Vite binds `localhost`, which is `::1` on macOS: use the host name `localhost`, never `127.0.0.1`. Editing a `server/*.mjs` file restarts the dev server; two quick edits can race and leave a second listener on another port — if the log says "Port … is already in use", stop the server and start it again.

## Finding

- The maintainer's direction (2026-09-27): the app calls no model and holds no key; instead it **is** an MCP server so an LLM session composes and creates. The repo already runs two MCP servers this way (CLI stdio + hosted HTTP at elabs-ai.com/mcp) with a dependency-free JSON-RPC handler — the same shape works inside the Vite dev server.
- The spec code under `src/spec/**` is React-free by rule (DG-09/10/26), so Node can run it for `spec.validate`/`compile` and the write-back edits (`edit-text.ts` is React-free too — verify; if it imports the store, split the pure part out).
- Rendering happens in the browser: the server relays a `render` request to the open app tab through the existing SSE channel (DG-21) and the tab answers with a PNG via `POST /api/workspace/render-result`. No headless browser.
- **Measured in hardening** (verified-apis, "Atlas wave 1"):
  - `server.ssrLoadModule("/src/server-surface.ts")` works from `configureServer`, lazily per request; an edited source file reaches the next call without a restart. No cache.
  - `compile-text.ts` is **not** React-free (it pulls the React Flow registry, `lucide-react` and the icon packs). The React-free half is `checkText` in a new `src/spec/check-text.ts`; `edit-text.ts` and `write-back.ts` are React-free as they are.
  - **Plugin middleware runs before Vite's host check and CORS.** DG-21's `/api/workspace` is open to a cross-origin `text/plain` POST from any web page (a localhost CSRF: trash, move). Step 2 closes it for both `/api/workspace` and `/mcp`.
  - A named SSE event (`event: atlas-request`) never reaches DG-21's `source.onmessage`; it needs `addEventListener`.
  - DG-21 mounted `useLiveReload()` in `SidebarNav`, which `#present` does not render: the stream closed while presenting. It must sit above the router — DG-22's `ShellServices` (on its branch) already does this.
  - Wire names cannot contain dots (`^[a-zA-Z0-9_-]{1,64}$`): `diagram.read` becomes `diagram_read`.
  - `compose_use_component` needs dialect v1 `use:` (DG-26), `story_set_steps` needs `story:` (DG-31), `atlas://schema/v1` is DG-26's. None can exist in wave 1: those items add them to this item's registries.

## Design (binding)

- **Transport.** `POST /mcp` only, JSON responses, **stateless** (no `Mcp-Session-Id`, no GET stream). `GET` and every other method → `405` with `Allow: POST`. No CORS headers. Batches allowed. — Every tool is request/response; the CLI's hosted server works the same way. This replaces the plan's "SSE response, GET stream, session id" (plan §11, change 2).
- **Localhost only.** `refuseNonLocal(req)` (`server/local-guard.mjs`): `Host` must be `localhost`, `127.0.0.1` or `[::1]` (any port); an `Origin`, when sent, must equal `http://<Host>`. Refusal → `403 {"error": …}`. Mounted first on `/api/workspace` and `/mcp`. Claude Code and curl send no `Origin` and pass.
- **Protocol.** `SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"]`; `initialize` echoes a supported requested version, else answers the newest. `serverInfo: { name: "atlas", version: "0.1.0" }`; `capabilities: { tools: {}, resources: {}, prompts: {} }`; `instructions: "Atlas: architecture diagrams as YAML files in a local workspace. Read the author-diagram prompt first."`
- **Errors.**

  | Case                                               | Answer                                                                   |
  | -------------------------------------------------- | ------------------------------------------------------------------------ |
  | A tool fails (bad args, invalid YAML, conflict, …) | a result `{ content: [{ type: "text", text }], isError: true }`          |
  | `WorkspaceError` with `extra.code`                 | same, text ends `(code: <code>)` (`exists`, `changed`, …)                |
  | Unknown tool / prompt; missing prompt argument     | `-32602` `Unknown tool: x` / `Unknown prompt: x` / `Missing argument: x` |
  | Unknown resource                                   | `-32002` `Resource not found: <uri>`                                     |
  | Unknown method                                     | `-32601` (a notification gets nothing)                                   |
  | Not an object / empty batch                        | `-32600` (empty batch: HTTP 400)                                         |
  | Unparsable body                                    | HTTP 400, `-32700 Parse error`                                           |
  | Body over 4 MB                                     | HTTP 413, `-32600 Request too large`                                     |
  | Only notifications                                 | HTTP 202, no body                                                        |

- **Every write validates first.** `diagram_write`, `diagram_create` and every `compose_*` run the app's own `checkDiagram` through the bridge: any **error** → nothing written, `isError` text `Nothing was written: the YAML has errors.\n- line N: <message> (<code> at <path>)`; warnings and info come back in the result as `warnings`.
- **Compose is the inspector's write-back.** `compose_*` edit the file's text through `write-back.ts` (every untouched byte stays, comments included), then validate, then write with `base` = the mtime they read. An edit the write-back cannot make exactly → `isError` "This edit cannot be made exactly in the file's text; use diagram_write."
- **The tab bridge.** Only a browser draws the canvas. The server sends `event: atlas-request` `data: { id, action, params }` on DG-21's `/api/workspace/events` stream; each tab answers `POST /api/workspace/render-result` `{ id, ok: true, result } | { id, ok: false, error } | { id, ok: false, hidden: true }`. First real answer wins; no connected tab → fail at once; every reached tab hidden → fail at once; no answer within `TAB_TIMEOUT_MS = 15_000` → fail. A hidden tab never draws (it does not paint).
- **Tools** (wire names; 15 in this item):

  | Tool                | Input                                                | Returns / does                                                                                                                    |
  | ------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
  | `workspace_tree`    | `{}`                                                 | DG-21 `list()`: folders, files with title, kind, mtime, size                                                                      |
  | `diagram_read`      | `{ path }` (a `.yaml`/`.yml` path)                   | `{ path, mtime, text }`; any other path → `isError` `Only .yaml diagrams can be read: "<path>".`                                  |
  | `diagram_write`     | `{ path, text, base }` (all required)                | validate, then write if `base` still matches → `{ path, mtime, size, warnings }`                                                  |
  | `diagram_create`    | `{ path, text }`                                     | validate, then exclusive create → same                                                                                            |
  | `diagram_move`      | `{ from, to }`                                       | never overwrites → `{ from, to }`                                                                                                 |
  | `diagram_trash`     | `{ path }`                                           | to `_trash/` → `{ path, trashedTo }`                                                                                              |
  | `spec_validate`     | `{ text }`                                           | `{ ok, issues: [{ severity, code, path, message, line?, col?, suggestion? }] }`                                                   |
  | `spec_compile`      | `{ text }`                                           | `{ ok, issues, diagram }` — the flattened AST (zones, nodes with `parent`, flows with `form`)                                     |
  | `spec_schema`       | `{}`                                                 | the v0 JSON Schema                                                                                                                |
  | `compose_set`       | `{ path, target, patch }`                            | `target`: node/zone id, `flow:<from>-><to>`, or `""` (top level); a `patch` value `null` removes the key                          |
  | `compose_add_nodes` | `{ path, into?, nodes: [{ id, … }] }`                | append to zone `into`'s children, or to top-level `nodes:`                                                                        |
  | `compose_add_flows` | `{ path, flows: [{ from, to, … }] }`                 | append to `flows:` in the shortest form                                                                                           |
  | `diagram_open`      | `{ path }`                                           | the tab opens it → `{ path, title }`                                                                                              |
  | `diagram_render`    | `{ path?, format?: "png" \| "svg", scale?: 1 \| 2 }` | PNG: `[{ type: "image", data, mimeType: "image/png" }, { type: "text", text: "{path,title,width,height}" }]`; SVG: two text items |
  | `story_present`     | `{ path }`                                           | the tab presents it → `{ path, title, steps }`                                                                                    |

  Later items add: DG-24 `catalog_search`, `catalog_get`, `catalog_missing`, `catalog_update`; DG-26 `compose_use_component`; DG-31 `story_set_steps`. The registry (`tools/index.mjs` `TOOL_GROUPS`) is the one list.

- **Thumbnails are not MCP data.** Since d2f7f0e2 the workspace also holds binary `<name>.thumb.png` files (480×270; the tab's autosave writes them through `POST /api/workspace/thumb { path, png }`). Every MCP read goes through `readDiagram(path)` (`tools/workspace.mjs`), which refuses any path not ending `.yaml`/`.yml`; `workspace_tree` lists diagrams only; `diagram_move`/`diagram_trash` carry the thumbnail along inside `workspace-fs.mjs`. No tool in this item reads or writes a thumbnail. A later tool that does derives the name with `thumbPathOf(path)` — never a hard-coded suffix.
- **Resources.** `atlas://workspace/<path>` (every file of `workspace_tree`, `application/yaml`; read through `readDiagram`) and `atlas://schema/v0` (`application/schema+json`). DG-24 adds `atlas://catalog/<vendor>`; DG-26 adds `atlas://schema/v1`. Providers: `resources.mjs` `RESOURCE_PROVIDERS`.
- **Prompts** are markdown files `mcp/prompts/<name>.md` with YAML frontmatter `{ name, description, arguments: [{ name, description, required }] }`, read on every call; `{{arg}}` is replaced (a missing optional argument → empty). This item ships `author-diagram` and `write-story`; DG-24 ships `fill-catalog`.
- **Connect strings — DG-23's `src/home/connect-info.ts` is the source; `mcp/README.md` repeats them verbatim** (markdown cannot import):
  - URL (`ATLAS_MCP_URL`): `http://localhost:5180/mcp`; server name (`ATLAS_MCP_NAME`): `atlas`.
  - Claude Code (`CLAUDE_CODE_COMMAND`): `claude mcp add --transport http atlas http://localhost:5180/mcp`
  - Claude Desktop (`CLAUDE_DESKTOP_CONFIG`, `JSON.stringify(…, null, 2)`): `{ "mcpServers": { "atlas": { "url": "http://localhost:5180/mcp" } } }`. Maintainer question, shared with DG-23: some Claude Desktop builds start only local commands and need the `mcp-remote` bridge instead — `{ "mcpServers": { "atlas": { "command": "npx", "args": ["-y", "mcp-remote", "http://localhost:5180/mcp"] } } }` (npx fetches it at run time; it is never a dependency here). Neither form was verified in hardening; whichever the maintainer picks changes that one constant and this README block together.
  - Prompt names (`ATLAS_PROMPTS`): `author-diagram`, `fill-catalog` (argument `vendor`), `write-story` (argument `path`). `author-diagram` takes `description` (required) and `path` (optional); DG-23's list shows it without an argument — a display choice, not a contract difference.
- **Dev server only.** The plugin is `apply: "serve"`; `vite preview` has no `/mcp`. The README says so.

## Steps

### 1. The React-free split — `check-text.ts`, icon names, `server-surface.ts`

Take from `c43d185d`: `src/spec/check-text.ts`, `src/state/compile-text.ts`, `src/icons/lucide-names.ts`, `src/icons/lucide-map.ts`, `src/icons/icon-names.ts`. Shape:

- `check-text.ts`: `IssueStage`, `DiagramIssue` (`{ stage, severity, code, path, message, range?, suggestion? }`), `CheckedText { ast, spec, view, origin, issues, ok }`, `checkText(text, iconNames)` = `compileText` without `toReactFlow`/`decorate`, on `ARCH_DEFINITIONS` (`compile/arch-definitions.ts`).
- `compile-text.ts`: `checkText(text, ICON_NAMES)` plus `graph = spec ? archRegistry.decorate(toReactFlow(spec, archRegistry.definitions)) : null`; re-exports `DiagramIssue`, `IssueStage`. Its exported names and types are unchanged.
- `lucide-names.ts`: `LUCIDE_NAMES` (the 40 names, `as const`), `LucideIconName`. `lucide-map.ts` ends `} as const satisfies Record<LucideIconName, LucideIcon>;`. `icon-names.ts` builds `ICON_NAMES` from `../../public/icons/index.json` plus `LUCIDE_NAMES` (no `lucide-map`, no `register-packs`).

Write `src/server-surface.ts` with this step's exports only (step 5 adds the rest):

```ts
/**
 * DG-35 — the React-free surface the dev server loads with Vite's `ssrLoadModule`
 * (`server/spec-bridge.mjs`). Everything here must stay free of React, the DOM and
 * `lucide-react`: the MCP tools run it in Node. Add an export here, never a React module.
 */
import { checkText } from "./spec/check-text";
import { ICON_NAMES } from "./icons/icon-names";

export {
  checkText,
  type CheckedText,
  type DiagramIssue,
} from "./spec/check-text";
export { buildArchSchema } from "./spec/dialect/schema";
export { parseArchYaml } from "./spec/dialect";
export { ICON_NAMES };

/** `checkText` against the app's own icon names — what the browser's compile checks. */
export function checkDiagram(text: string) {
  return checkText(text, ICON_NAMES);
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`; `grep -cE "from \"(react|lucide-react|@xyflow/react)\"" apps/diagram/src/spec/check-text.ts apps/diagram/src/icons/icon-names.ts apps/diagram/src/icons/lucide-names.ts apps/diagram/src/server-surface.ts` → `0` each; in the browser the examples draw exactly as before, with no console error. Step 4 proves Node loads it.

### 2. The localhost guard

Take `server/local-guard.mjs` (`hostnameOf(host)`, `refuseNonLocal(req)` → a reason string or `null`; it imports `URL` from `node:url`, which the lint config wants). In `workspace-plugin.mjs`, the `/api/workspace` middleware starts with:

```js
// DG-35: plugin middleware runs before Vite's host check and CORS (local-guard.mjs).
const refused = refuseNonLocal(req);
if (refused) return send(res, 403, { error: refused });
```

**Check:** a scratch probe with `node:http` (fetch cannot forge `Host`), kept outside the repo, run with `PORT=<PORT> node probe.mjs`:

```js
import http from "node:http";
const PORT = Number(process.env.PORT);
const req = (method, path, headers, body) =>
  new Promise((resolve, reject) => {
    const r = http.request(
      { host: "localhost", port: PORT, method, path, headers },
      (res) => {
        let s = "";
        res
          .on("data", (d) => (s += d))
          .on("end", () => resolve(`${res.statusCode} ${s.slice(0, 90)}`));
      },
    );
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
console.log(await req("GET", "/api/workspace/tree", { Host: "evil.example" }));
console.log(
  await req(
    "POST",
    "/api/workspace/trash",
    {
      Host: `localhost:${PORT}`,
      Origin: "https://evil.example",
      "Content-Type": "text/plain",
    },
    '{"path":"examples/nope.yaml"}',
  ),
);
console.log(
  await req("GET", "/api/workspace/tree", { Host: `localhost:${PORT}` }),
);
```

→ `403 {"error":"This server only answers requests addressed to localhost."}`, `403 {"error":"Requests from https://evil.example are not allowed."}`, `200 {"folders":[…`. In the browser the app still loads the tree, autosaves and live-reloads (same-origin requests carry a matching `Origin`).

### 3. The JSON-RPC handler, the HTTP middleware, the registry

Take `server/mcp/handler.mjs`, `server/mcp/http.mjs`, `server/mcp/tools/index.mjs`. Shape:

- `handler.mjs`: `SUPPORTED_PROTOCOL_VERSIONS`, `SERVER_INFO`, `textContent(text)`, `checkArgs(schema, value, at = "arguments")` (the JSON-Schema subset the tools use: `type` object/array/string/number/integer/boolean, `properties`, `required`, `additionalProperties: false`, `enum`, `items`), and `async handleMessage(msg, ctx)` for `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `prompts/list`, `prompts/get`, `resources/list`, `resources/read`, answering per Design. A handler's return value becomes `textContent(JSON.stringify(v, null, 2))` unless it already has a `content` array (an image).
- `ctx` = `{ tools: { list(), get(name) }, prompts: { list(), get(name, args) }, resources: { list(), read(uri) }, bridge, events, tab }`.
- `http.mjs`: `createMcpMiddleware(ctx)`, a Connect handler: guard → `req.url !== "/"` 404 → non-POST 405 `Allow: POST` → body over 4 MB 413 → parse → one message or a batch (`Promise.all`) → 202 when every answer is `null`, else 200 JSON.
- `tools/index.mjs`: `TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/`, `TOOL_GROUPS`, `createToolRegistry(groups = TOOL_GROUPS)` → `{ list, get }`; it throws on a bad or duplicate name. For this step set `TOOL_GROUPS = []`.

Mount in `configureServer`, after the `/api/workspace` middleware (step 6 replaces the empty prompts and resources):

```js
const ctx = { tools: createToolRegistry(), events };
ctx.prompts = { list: async () => [], get: async () => null };
ctx.resources = { list: async () => [], read: async () => null };
server.middlewares.use("/mcp", createMcpMiddleware(ctx));
```

**Check:** a scratch `rpc(method, params)` helper posting `{ jsonrpc: "2.0", id, method, params }` to `${ATLAS}/mcp` with `Content-Type: application/json`:

| Request                                                                                                       | Expected                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initialize { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "0" } }` | `{"protocolVersion":"2025-06-18","capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"atlas","version":"0.1.0"},"instructions":"Atlas: …"}` |
| the same with `protocolVersion: "1999-01-01"`                                                                 | `protocolVersion: "2025-06-18"`                                                                                                                                      |
| `notifications/initialized` (no id)                                                                           | HTTP `202`                                                                                                                                                           |
| `ping`                                                                                                        | `{}`                                                                                                                                                                 |
| `tools/list`                                                                                                  | `{"tools":[]}`                                                                                                                                                       |
| `nope/nope`                                                                                                   | `{"code":-32601,"message":"Method not found: nope/nope"}`                                                                                                            |
| body `{not json`                                                                                              | HTTP `400`, `-32700`                                                                                                                                                 |
| body `[]`                                                                                                     | HTTP `400`, `-32600`                                                                                                                                                 |
| a batch of a ping and a notification                                                                          | a one-element array                                                                                                                                                  |
| `GET /mcp`                                                                                                    | `405`, `Allow: POST`                                                                                                                                                 |
| `POST /mcp/x`                                                                                                 | `404`                                                                                                                                                                |

Typecheck → `0`.

### 4. The spec bridge, the workspace tools, the spec tools

Take `server/spec-bridge.mjs`, `server/mcp/tools/workspace.mjs`, `server/mcp/tools/spec.mjs`. Shape:

- `SURFACE = "/src/server-surface.ts"`; `createSpecBridge(server)` → `{ load, validate, assertValid }`. `load()` = `server.ssrLoadModule(SURFACE, { fixStacktrace: true })`, per call, **no cache**, never in `configureServer`'s body. `validate(text)` → `{ ok, issues: [{ severity, code, path, message, line?, col?, suggestion? }] }` (line/col from `range.start`). `assertValid(text)` throws the Design's "Nothing was written" text or returns the issues.
- `workspace.mjs` exports `PATH` (the shared `path` schema), `readDiagram(path)` (refuses a path not ending `.yaml`/`.yml`, else `workspace-fs.mjs` `read`; every MCP read uses it — Design, "Thumbnails") and `workspaceTools` (six tools per Design; each handler calls `server/workspace-fs.mjs`, the same functions as `/api/workspace`).
- `spec.mjs` exports `specTools`: `spec_validate`, `spec_compile` (`{ ok, issues, diagram: checkDiagram(text).ast }`), `spec_schema`.
- `TOOL_GROUPS = [workspaceTools, specTools]`; `ctx.bridge = createSpecBridge(server)`.

**Check:**

| Call                                                        | Expected                                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/list`                                                | 9 names: `workspace_tree diagram_read diagram_write diagram_create diagram_move diagram_trash spec_validate spec_compile spec_schema` |
| `diagram_read {}`                                           | `isError`, text `arguments.path is required.`                                                                                         |
| `spec_validate` on `examples/lakehouse-aws.yaml`'s text     | `ok: true` (two `info` `zone-endpoint` issues at 61702bd1)                                                                            |
| `spec_validate` on `diagram: "0"` plus a flow to `nowhere`  | `ok: false`, an `unknown-endpoint` error with `line` and `col`                                                                        |
| `diagram_create _probe/p.yaml` (valid)                      | `{ path, mtime, size, warnings: [] }`                                                                                                 |
| the same again                                              | `isError` `… already exists. (code: exists)`                                                                                          |
| `diagram_write` with `base` = that mtime                    | written                                                                                                                               |
| `diagram_write` with the old `base`                         | `isError` `… changed on disk. (code: changed)`                                                                                        |
| `diagram_create` with an error                              | `isError` `Nothing was written: the YAML has errors.\n- line …`, and no file                                                          |
| `diagram_read { path: "../package.json" }`                  | `isError` `Only .yaml diagrams can be read: "../package.json".`                                                                       |
| `diagram_read { path: "../x.yaml" }`                        | `isError` `'..' is not allowed in a workspace path.`                                                                                  |
| `diagram_read { path: "examples/lakehouse-aws.thumb.png" }` | `isError` `Only .yaml diagrams can be read: "examples/lakehouse-aws.thumb.png".`                                                      |
| `diagram_move`, then `diagram_trash { path: "_probe" }`     | `{ from, to }`, then `{ path: "_probe", trashedTo: "_trash/<stamp>-_probe" }`                                                         |
| `spec_schema`                                               | `title: "brand-ui architecture diagram (dialect v0)"`                                                                                 |

Live reload of the code: change a message string in `src/spec/dialect/validate.ts`, call `spec_validate` again → the new text with no restart; revert. Delete the probe's `_trash/<stamp>-_probe` folder afterwards (your own file). Typecheck → `0`.

### 5. Compose — `appendEntries`, `entry-text.ts`, the compose tools

Take `src/spec/dialect/entry-text.ts` and `server/mcp/tools/compose.mjs`, and append `appendEntries` to `write-back.ts` (`git diff 9581961f c43d185d -- apps/diagram/src/spec/dialect/write-back.ts` is exactly that one function, after `moveEntry`). Shapes:

```ts
// write-back.ts — insert `items` (each a "- …\n" block at indent 0) at the end of the list at
// `listPath` ("nodes", "flows" or "<zonePath>.children"); a missing list gets its header after
// the holder's last key. null when it cannot be exact (a flow-style list or holder).
export function appendEntries(
  text: string,
  listPath: string,
  items: readonly string[],
): string | null;

// entry-text.ts
export type NewEntryValue = string | number | boolean | readonly string[];
export function nodeItem(
  fields: Readonly<Record<string, NewEntryValue>>,
): string; // "- id: x\n  title: …\n", id first, lists as [a, b]
export interface NewFlow {
  from: string;
  to: string;
  direction?: "forward" | "both";
  label?: string;
  [key: string]: NewEntryValue | undefined;
}
export function flowItem(flow: NewFlow): string; // "- a -> b\n" | "- a -> b: Label\n" | "- a -> b: { label: …, kind: … }\n"
```

`server-surface.ts` gains:

```ts
export {
  appendEntries,
  applyEdits,
  moveEntry,
  removeEntries,
  setEntriesKeys,
  setEntryKeys,
  setFlowKeys,
} from "./spec/dialect/write-back";
export { flowItem, nodeItem } from "./spec/dialect/entry-text";
```

`compose.mjs`: `editFile(path, ctx, edit)` = `readDiagram(path)` → `surface.checkDiagram(text).ast` (none → `isError`) → `edit(text, ast, surface)` (null → the Design's "cannot be made exactly") → `ctx.bridge.assertValid(next)` → `workspace.write(path, next, { base: file.mtime })` → `{ ...written, warnings }`. `compose_set` resolves `target`: `""` → the top level, with `{ after: "title" }`; `flow:<from>-><to>` → `setFlowKeys(text, flow, patch)`; an id → `setEntryKeys(text, entry.path, patch)`. JSON `null` → `undefined` (remove). `TOOL_GROUPS = [workspaceTools, specTools, composeTools]`.

**Check:** create `_probe/compose.yaml` with

```yaml
diagram: "0"
title: Compose probe # keep this comment
zones:
  - id: cloud
    owner: saas
    title: Cloud
    children:
      - id: api
        icon: aws/lambda
        title: API
```

then, in order:

1. `compose_add_nodes { into: "cloud", nodes: [{ id: "db", type: "datastore", icon: "aws/dynamodb", title: "Orders", badges: ["pii", "eu"] }] }`
2. `compose_add_nodes { nodes: [{ id: "users", type: "actor", icon: "lucide/users", title: "Users" }] }`
3. `compose_add_flows { flows: [{ from: "users", to: "api" }, { from: "api", to: "db", label: "Write" }, { from: "db", to: "api", label: "Read", kind: "data", secure: "tls" }] }`
4. `compose_set { target: "api", patch: { title: "Orders API", subtitle: "Lambda" } }`
5. `compose_set { target: "flow:users->api", patch: { step: 1, label: "HTTPS" } }`
6. `compose_set { target: "", patch: { direction: "TB" } }`
7. `compose_set { target: "api", patch: { subtitle: null } }`

`diagram_read` → exactly:

```yaml
diagram: "0"
title: Compose probe # keep this comment
direction: TB
zones:
  - id: cloud
    owner: saas
    title: Cloud
    children:
      - id: api
        icon: aws/lambda
        title: Orders API
      - id: db
        type: datastore
        icon: aws/dynamodb
        title: Orders
        badges: [pii, eu]
nodes:
  - id: users
    type: actor
    icon: lucide/users
    title: Users
flows:
  - users -> api: { label: HTTPS, step: 1 }
  - api -> db: Write
  - db -> api: { label: Read, kind: data, secure: tls }
```

Refusals: `compose_set { target: "flow:api->nope", patch: { step: 2 } }` → `isError` `No flow api -> nope.`; `compose_add_flows { flows: [{ from: "api", to: "ghost" }] }` → `isError` `Nothing was written: … (unknown-endpoint at flows[3].to)`, file unchanged. `spec_compile` of the text → nodes `api` and `db` with `parent: "cloud"`, `users` without; three flows with `form: "shorthand"`. Trash `_probe`, delete your `_trash` entry. Typecheck → `0`.

### 6. Prompts and resources

Take `server/mcp/prompts.mjs`, `server/mcp/resources.mjs`, `mcp/prompts/author-diagram.md`, `mcp/prompts/write-story.md`. Shape:

- `prompts.mjs`: `PROMPTS_DIR` = `apps/diagram/mcp/prompts`, resolved from `import.meta.url`; frontmatter `/^---\n([\s\S]*?)\n---\n?/` parsed with `yaml`'s `parse`; `createPrompts()` → `{ list(), get(name, args) }`; `get` → `null` for an unknown name, throws `Missing argument: <name>` for a missing required one, answers `{ description, messages: [{ role: "user", content: { type: "text", text } }] }`.
- `resources.mjs`: `workspaceResources` (reads through `readDiagram`), `schemaResources`, `RESOURCE_PROVIDERS`, `createResources(ctx, providers = RESOURCE_PROVIDERS)` → `{ list, read }`; `read` returns `null` on a 404 or ENOENT.
- The mount becomes:

```js
const ctx = {
  tools: createToolRegistry(),
  bridge: createSpecBridge(server),
  events,
};
ctx.prompts = createPrompts();
ctx.resources = createResources(ctx);
server.middlewares.use("/mcp", createMcpMiddleware(ctx));
```

The prompts' content is binding. `author-diagram`: arguments `description` (required) and `path` (optional); the loop tree → icons → `spec_validate` → create, or write with `base` → `diagram_render` → compose fixes; the v0 cheat-sheet; the rules. An `unknown-icon` warning "may carry a `suggestion`" (DG-24 adds it). `write-story`: argument `path` (required); in v0 a story is the `step:` numbers on flows, set with `compose_set` on `flow:<from>-><to>`; it reads the `warnings` each `compose_set` returns (`duplicate-step`).

**Check:**

| Call                                                                | Expected                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `prompts/list`                                                      | `author-diagram` (arguments `description` required, `path`) and `write-story` (`path` required)               |
| `prompts/get author-diagram { description: "x" }`                   | one `user` message, no `{{` left in it                                                                        |
| `prompts/get author-diagram {}`                                     | `-32602 Missing argument: description`                                                                        |
| `prompts/get nope`                                                  | `-32602 Unknown prompt: nope`                                                                                 |
| `resources/list`                                                    | one `atlas://workspace/<path>` per workspace file, plus `atlas://schema/v0`                                   |
| `resources/read atlas://schema/v0`                                  | `mimeType: "application/schema+json"`                                                                         |
| `resources/read atlas://workspace/nope.yaml`                        | `-32002 Resource not found: atlas://workspace/nope.yaml`                                                      |
| `resources/read atlas://workspace/examples/lakehouse-aws.thumb.png` | `-32602 Only .yaml diagrams can be read: "examples/lakehouse-aws.thumb.png".`; `resources/list` has no `.png` |
| the ```yaml block of `author-diagram.md`through`spec_validate`      | `{ "ok": true, "issues": [] }`                                                                                |

### 7. The tab bridge — render, open, present

Server: take `server/mcp/tab-bridge.mjs` (`TAB_EVENT = "atlas-request"`, `TAB_TIMEOUT_MS = 15_000`, `createTabBridge(hub)` → `{ request(action, params), resolve(answer), close() }`) and `server/mcp/tools/render.mjs` (`renderTools`: `diagram_open`, `diagram_render`, `story_present`). In `workspace-plugin.mjs`:

```js
// createEvents(watcher)'s returned object gains:
send(type, data) {
  const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(frame);
  return clients.size;
},
// readJson(req, limit = MAX_JSON_BYTES), and a new const below 9581961f's MAX_JSON_BYTES
// (the PNG-thumbnail size; keep it as it is):
const MAX_RENDER_BYTES = 16 * 1024 * 1024;
// route(req, res, url, events, tab) gains:
case "POST /render-result": {
  const accepted = tab.resolve(await readJson(req, MAX_RENDER_BYTES));
  return send(res, 200, { accepted });
}
// configureServer:
const tab = createTabBridge(events);
server.httpServer?.once("close", () => {
  tab.close();
  events.close();
});
// route(req, res, url, events, tab); ctx gains `tab`; TOOL_GROUPS gains renderTools.
```

Tab: in `live-reload.ts`, add `onServerEvent(type, listener)`: a module map of named listeners, attached with `source.addEventListener(type, …)` to every live `EventSource` and to each new one in `startLiveReload` (`sources.delete(source)` in its cleanup). The change is `git diff 9581961f c43d185d -- apps/diagram/src/workspace/live-reload.ts`. Take `src/workspace/tab-requests.ts` and **adapt its two navigation calls to DG-22**:

DG-22's names below are read from its branch `diagram/dg-22-shell-v2` at 5a949968 (not merged when this was hardened); confirm them on the merged tree first — Stop conditions.

- **Open.** The reference's `show(path)` awaits v1's `workspaceActions.open(path)`. In DG-22 the open-document action is `openDoc(path)` (`shell/mode-store.ts`): it returns `void`, adds a tab and navigates to `#d/<path>`; the load happens later, in `app.tsx`'s route effect (`syncDocRoute` → `workspaceActions.open`). So `show` becomes:

  ```ts
  // DG-22 opens through the route; wait until the diagram store holds the file.
  if (path && diagramStore.get().path !== path) {
    openDoc(path);
    if (modeStore.get().pendingOpen === path) {
      throw new Error(
        "The Atlas tab is asking whether to replace unsaved edits. Answer it in the tab, then retry.",
      );
    }
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (diagramStore.get().path === path) return done(resolve);
        const route = parseRoute(window.location.hash);
        // DG-22 routes home (and toasts) when the open fails.
        if (route.kind !== "doc" || route.path !== path)
          done(() => reject(new Error(`Could not open ${path}.`)));
      };
      const done = (settle: () => void) => {
        unsubscribe();
        settle();
      };
      const unsubscribe = diagramStore.subscribe(check);
      check();
    });
  }
  ```

  (If DG-22's store `subscribe` is named differently, use its name; the logic stays.) Then keep the reference's wait exactly: two `requestAnimationFrame`s, then `canvasDrawn()`. Without the frames, `canvasDrawn` can see the OLD canvas and resolve at once. `path` in the answer is `diagramStore.get().path`.

- After the wait, before drawing: `if (!diagramStore.get().drawn.graph) throw new Error("Nothing to draw: the file is empty or has errors — spec_validate its text.")`. Since 5eb18d1a a loaded document never keeps the previous drawing. Not run in hardening.
- **Present.** The reference calls `enterPresentation()` (v1: sets `#present`). Use DG-22's route: `navigate({ kind: "doc", path, present: true })` (`routes/use-hash.ts`).
- Answer `hidden` when `document.visibilityState === "hidden"`. `render` = `pictureOfCanvas(title)`, then `pngBlob(picture, scale ?? 1)` → base64 via `FileReader.readAsDataURL`, or `picture.svg` for SVG.

**Mount.** DG-22 already renders `ShellServices` (`shell/diagram-shell.tsx`) once in `App`, above `RouteView`, and it calls `useAutosave()` and `useLiveReload()` — the stream already survives presenting. Add one line there, by hand:

```tsx
export function ShellServices() {
  useAutosave();
  useLiveReload();
  useTabRequests(); // DG-35: the MCP server's render/open/present requests
  return null;
}
```

If the merged DG-22 has no such component, mount `useLiveReload(); useTabRequests();` in `App` before the route view instead and delete any other `useLiveReload()` call. Either way exactly one of each remains: `grep -rn "useLiveReload()\|useTabRequests()" apps/diagram/src` → two lines, in the same function.

**Check** (your dev server, a real browser tab on it, `diagram_*` over HTTP):

| Case                                                                                                                                   | Expected                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `tools/list`                                                                                                                           | 15 tools                                                                                                                |
| `diagram_render` with no tab open                                                                                                      | `isError` `No Atlas tab is open. Open http://localhost:5180 in a browser (a visible window), then retry.` within 100 ms |
| `diagram_render { path: <the open file> }`                                                                                             | an `image/png` item plus `{ path, title, width, height }`; the PNG shows the diagram (look at it)                       |
| `diagram_render { path: <another file> }`                                                                                              | the tab switches to it; the PNG is the NEW file, not the old one                                                        |
| `story_present { path: "examples/clickhouse-cloud-stack.yaml" }`                                                                       | `{ path, title, steps: 5 }`; the tab is presenting                                                                      |
| `diagram_render { format: "svg" }` while presenting                                                                                    | answers (the stream survived)                                                                                           |
| in the tab's console, `Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })`, then a render | `isError` `The Atlas tab is in the background, …` within 100 ms; reload the tab afterwards                              |
| in the tab's console, make `fetch` to `render-result` never settle, then `diagram_open`                                                | `isError` `The Atlas tab did not answer within 15 s.` after about 15 000 ms; reload afterwards                          |

Hardening measured these with v1 navigation at 61702bd1: 203 ms and 342 ms for a PNG, 110 ms for SVG while presenting, 38 and 36 ms for the two refusals, 15 053 ms for the timeout; after merging 9581961f, a PNG of another file again in 341 ms and "No Atlas tab is open" in 32 ms. Typecheck → `0`.

### 8. The skill and the README

`mcp/README.md`, with `connect-info.ts`'s strings verbatim (Design, "Connect strings"). If the maintainer has answered the Claude Desktop question by the time you write this, use the chosen form in both places; otherwise the `url` form below, as `connect-info.ts` ships it:

````md
# Atlas MCP server

Atlas's dev server is also an MCP server: an LLM session (Claude Code, Claude Desktop) reads,
writes, validates and renders the diagrams in `apps/diagram/workspace/`. Atlas itself calls no
model and holds no key. It answers only requests addressed to localhost, and only while
`pnpm --filter @elabs-ai/diagram dev` runs (not `vite preview`).

Endpoint: `http://localhost:5180/mcp`

## Claude Code

```sh
claude mcp add --transport http atlas http://localhost:5180/mcp
```

## Claude Desktop

Add to `claude_desktop_config.json`, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "atlas": {
      "url": "http://localhost:5180/mcp"
    }
  }
}
```

If your Claude Desktop only starts local commands, use the `mcp-remote` bridge instead (npx
fetches it when Claude Desktop starts):

```json
{
  "mcpServers": {
    "atlas": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:5180/mcp"]
    }
  }
}
```

## Prompts

- `author-diagram` — draw a diagram from a description.
- `fill-catalog` — fill one vendor's catalog entries.
- `write-story` — give a diagram a step-by-step walk-through and present it.

## A first session

1. Start Atlas and open http://localhost:5180 in a visible window (renders need it).
2. Connect as above; ask for the `author-diagram` prompt with three sentences about your landscape.
3. The session validates, creates the file and renders it; the tab shows it.
4. Ask it to fix what reads badly; every write is validated first, nothing broken is saved.
5. Run `write-story` on the file to add steps and present them.

## Skill

Copy `mcp/skills/atlas/` to `~/.claude/skills/atlas/` for the authoring loop in every session.
````

Then the Design's tool table. (`fill-catalog` is served once DG-24 lands; DG-24 does not edit this README.)

`mcp/skills/atlas/SKILL.md`: frontmatter `name: atlas` and `description: Author architecture diagrams in Atlas through its MCP server — the loop, the tools, the dialect rules.`; sections **Loop** (`workspace_tree` → `diagram_read` or the cheat-sheet → `spec_validate` → `diagram_create` / `diagram_write` with `base` → `diagram_render` → look → `compose_*` fixes → `write-story`), **Tools** (the 15 names, one line each), **Conventions** (ids: a letter, then letters, digits, `_` or `-`; top-level zones need `owner:`; `external` nodes outside zones; icons `vendor/name` or `lucide/<name>`), **Do not** (write `position:` unless the user laid the diagram out by hand; write without `base`; delete — trash instead; render without a visible tab).

**Check:** `grep -c "claude mcp add --transport http atlas http://localhost:5180/mcp" apps/diagram/mcp/README.md` → `1`; `grep -c '"url": "http://localhost:5180/mcp"' apps/diagram/mcp/README.md` → `1`. `connect-info.ts` builds its strings from constants (a template literal and `JSON.stringify`), so grep its sources instead: if DG-23 is merged, `grep -cE 'ATLAS_MCP_URL = "http://localhost:5180/mcp"|ATLAS_MCP_NAME = "atlas"|url: ATLAS_MCP_URL' apps/diagram/src/home/connect-info.ts` → `3`. `head -4 apps/diagram/mcp/skills/atlas/SKILL.md` shows the frontmatter.

### 9. The builder's proof session (HTTP) and the findings doc

A scratch Node script (not committed) speaking JSON-RPC to `${ATLAS}/mcp`, with a visible browser tab open on your port, as a model would:

1. `initialize` → `notifications/initialized` → `prompts/get author-diagram { description: "A retailer runs its shop on AWS Lambda behind API Gateway, keeps orders in DynamoDB and streams them to Snowflake for analytics. Staff use Analytics Cloud dashboards on Snowflake. Customers reach the shop from the internet." }`.
2. Write a first draft **with one deliberate mistake** (a flow to an id that does not exist) → `spec_validate` → the `unknown-endpoint` error with line and col → fix → `diagram_create proof/retail.yaml`.
3. `diagram_render { path: "proof/retail.yaml" }` → save the PNG as `docs/findings/DG-35-proof.png`.
4. `prompts/get write-story { path: "proof/retail.yaml" }` → two `compose_set` calls setting `step: 1` and `step: 2` on two flows → `story_present`.
5. Trash `proof/` and delete your `_trash` entry.

`docs/findings/DG-35-mcp-server.md`: each call's method, tool, `ok` or `isError`, and time in ms; the PNG; anything that surprised you. **Check:** the file and the PNG exist; every call answered as its step's Check says.

### 10. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # 0 errors; the warning count equals the base's
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
git diff --stat <base> -- packages/                  # empty: nothing under packages/ changed
git diff <base> -- apps/diagram/package.json pnpm-lock.yaml   # empty: no dependency
```

## Acceptance

Builder (proved in the PR, outputs quoted):

- Steps 3–7's Check tables pass on the merged tree, over HTTP.
- `diagram_write`, `diagram_create` and `compose_*` with a broken YAML return the issues and write nothing (steps 4, 5).
- `diagram_render` returns an image with a visible tab, and a clear message with no tab or a hidden one (step 7).
- A request with a foreign `Host` or `Origin` gets 403 on `/mcp` and `/api/workspace` (step 2).
- Step 9's session and the findings doc; the README's and `connect-info.ts`'s connect strings are identical (step 8).
- Nothing under `packages/` changed; no new dependency (step 10).

Maintainer (at the wave-1 gate, on :5180):

- A real Claude Code session, connected with the README's `claude mcp add` line, runs `author-diagram` on three sentences, renders, fixes one validation error it made, adds a two-step story and presents it in the open tab (the plan's proof).
- Claude Desktop connects with the README's first block (`url`); if it does not, the `mcp-remote` block, and then that form replaces the first in both the README and `connect-info.ts` `CLAUDE_DESKTOP_CONFIG` (DG-23's file, one constant).

## Test / gate

Step 10's commands, steps 2–7's Checks and step 9's session.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- `ssrLoadModule` of `server-surface.ts` pulls in React, `lucide-react` or `@xyflow/react` (an error like "document is not defined", or a `.tsx` in the stack): a React import leaked into the surface's graph. Stop and find it; do not stub the DOM.
- Anything would need a dependency (the MCP SDK, `mcp-remote` in `package.json`, a headless browser, chokidar): stop; the design is dependency-free.
- DG-22's merged code has no `openDoc(path)` (or another single open-document action), no `navigate`/`toHash` taking `{ kind: "doc", path, present: true }`, or `diagramStore`'s `path` no longer names the loaded file: stop and report. Do not add a second way to open a document.
- A compose case writes text other than step 5's expected file (a changed untouched line, a lost comment): stop. The write-back is wrong, not the test.
- The render PNG shows the previously open diagram: the two-frame wait is missing, or DG-22 opens documents asynchronously after the route change. Stop and report with timings.
- Anything needs :5180, :5190 or :5191 started, stopped or called: stop.

## Notes for later items

- **DG-24** adds `tools/catalog.mjs` to `TOOL_GROUPS`, a `catalogResources` provider to `RESOURCE_PROVIDERS`, and `mcp/prompts/fill-catalog.md`; it sends `events.send("catalog", { vendor })` and listens with `onServerEvent("catalog", …)`.
- **DG-26** adds `compose_use_component` and `atlas://schema/v1`. **DG-31** adds `story_set_steps` and moves `write-story` from `step:` to `story:`. **DG-32** may add a `step` parameter to `story_present`.
- **DG-23** owns `src/home/connect-info.ts`: this item's README repeats its strings verbatim and may import it, never edits it.
- **Thumbnails** (`<name>.thumb.png`, d2f7f0e2): a later tool that reads or writes one uses `thumbPathOf` from `workspace-fs.mjs`, never a suffix of its own, and never through `readDiagram`.

## Orchestrator notes

- Opus. Build in the order of the steps; each tool group gets its HTTP Check before the next.
- Hardening (2026-09-27): the session id and the GET stream are dropped (stateless, Design); the catalog tools, resource and prompt moved to DG-24 (they need its read model); `src/home/start-from.tsx` removed from touches — nothing under `src/home/` is touched (DG-23 owns the connect dialog and `connect-info.ts`); the Claude Desktop block follows `connect-info.ts`'s `url` form, `mcp-remote` as the documented fallback; MCP reads refuse thumbnails (c43d185d); `depends_on` gains DG-22 (routes). `compose_use_component`, `story_set_steps` and `atlas://schema/v1` are impossible in wave 1 and belong to DG-26 and DG-31.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-35-mcp-server.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-35
title: "Atlas MCP server: /mcp on the dev server — workspace, spec, compose, catalog, render tools; resources; prompts; skill"
status: done
release: R1 (slimmed 2026-09-27 — see the R1 scope box)
priority: P0
effort: L (4 days)
wave: 1
depends_on: [DG-21, DG-22]
blocks: [DG-24, DG-34]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/server/local-guard.mjs (new — Host/Origin guard for /api/workspace and /mcp)
  - apps/diagram/server/mcp/handler.mjs (new — async JSON-RPC handler, modelled on packages/cli/lib/mcp.mjs)
  - apps/diagram/server/mcp/http.mjs (new — stateless Streamable-HTTP Connect middleware, modelled on packages/cli/lib/mcp-http.mjs)
  - apps/diagram/server/mcp/tools/index.mjs, workspace.mjs, spec.mjs, compose.mjs, render.mjs (new)
  - apps/diagram/server/mcp/prompts.mjs, resources.mjs, tab-bridge.mjs (new)
  - apps/diagram/server/spec-bridge.mjs (new — Vite ssrLoadModule of src/server-surface.ts)
  - apps/diagram/server/workspace-plugin.mjs (guard on /api/workspace; hub `send`; `POST /render-result`; mount /mcp)
  - apps/diagram/src/server-surface.ts (new — the one module the server loads)
  - apps/diagram/src/spec/check-text.ts (new — the React-free half of compile-text.ts)
  - apps/diagram/src/state/compile-text.ts (calls checkText)
  - apps/diagram/src/icons/lucide-names.ts (new), lucide-map.ts, icon-names.ts (icon names without lucide-react)
  - apps/diagram/src/spec/dialect/write-back.ts (appended — `appendEntries`)
  - apps/diagram/src/spec/dialect/entry-text.ts (new — `nodeItem`, `flowItem`)
  - apps/diagram/src/workspace/live-reload.ts (`onServerEvent` for named SSE events)
  - apps/diagram/src/workspace/tab-requests.ts (new — the tab answers render/open/present)
  - apps/diagram/src/shell/diagram-shell.tsx (DG-22's `ShellServices` gains `useTabRequests()`; fallback when DG-22 has no `ShellServices`: app.tsx)
  - apps/diagram/mcp/prompts/author-diagram.md, write-story.md (new)
  - apps/diagram/mcp/skills/atlas/SKILL.md (new)
  - apps/diagram/mcp/README.md (new — connecting from Claude Code / Claude Desktop)
  - apps/diagram/docs/findings/DG-35-mcp-server.md, DG-35-proof.png (new)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §11, V14
hardened: 2026-09-27 against diagram/atlas-integrate 61702bd1, then 9581961f merged in (f59d9d08: PNG thumbnails d2f7f0e2, home/card APIs). Reference code on branch diagram/harden-w1-mcp, tip c43d185d — 0a34f7de (handler, http, guard, workspace + spec tools, bridge, React-free split), e551aa09 (compose, prompts, resources, tab bridge), 483d52e1 + a2f3e978 (prompt wording), c43d185d (MCP reads refuse thumbnails); docs 4509fe60 + 303a8be5 + 75e3697e. DG-22 names (openDoc, navigate, ShellServices) read on diagram/dg-22-shell-v2 5a949968 and re-read unchanged at 7515caf2, not yet merged. DG-24 later adds `entrySnippet` to `server-surface.ts` and a fifth tool group (19 tools); this item stops at 15. Typechecked, lint 0 errors (12 baseline warnings), audit 0/0, Prettier-clean; driven over HTTP on :5192 and with a real browser tab, again after the merge
```
