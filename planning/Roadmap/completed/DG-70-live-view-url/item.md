---
type: "Roadmap Item"
title: "Live view URL: a chrome-less, read-only `#v/<path>` that redraws as the MCP session writes — returned by every writing tool"
description: "Live view URL: a chrome-less, read-only `#v/<path>` that redraws as the MCP session writes — returned by every writing tool"
tags: ["roadmap","DG-70","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S–M (1 day)"
depends_on: ["DG-21","DG-35"]
source: "maintainer 2026-09-27 22:48 — \"a url the session which runs it can open and show the building process in real time. no buttons, no user interaction, a pure view of the building-up diagram\""
---


## Delivery — 2026-09-28

Merged and pushed to origin/main at `2fd13552` (worker `281ff1ab`, merge `10a8f110`). Independent review passed. Four theme/viewport live browser cases and four dirty-editor transition checks pass on the final merged code; no browser errors, writes or thumbnail leakage. MCP construction recording and screenshots: `../.evidence/roadmap-live-view/`; final integration results: `../.evidence/roadmap-integration/live/`. All 342 app Node tests, typecheck, build and strict audit pass. Local `flows: []` append and unused Monaco occurrence-highlighter disposal fixes are included.


# DG-70 Watch the diagram being built

## Finding

An LLM session composing through the MCP is blind: it writes YAML and cannot see the picture. Claude Code and Claude Desktop can open a URL in a browser they control (built-in browser, Chrome extension, Playwright) and read a screenshot. Atlas already has live reload per document (DG-21 SSE) and a shell route `#d/<path>` — but that route carries rail, tabs, top bar, editor and inspector, and it needs a click to open the file. What is missing is a **pure view**.

## Rules

- **Route `#v/<path>`** (view). Renders *only* the picture: title block, canvas, legend — on the app's canvas surface, no rail, no tabs, no top bar, no editor, no inspector, no toasts, no keyboard shortcuts, no context menus. `nodesDraggable`, `elementsSelectable`, `nodesConnectable` false; panning and zooming off (`panOnDrag`, `zoomOnScroll`, `zoomOnPinch`, `zoomOnDoubleClick` false); the picture is **fitted** to the viewport on every redraw (`fitView` with the same padding as export). Theme follows the app's stored theme; `&theme=light|dark` overrides (screenshots want a known ground).
- **It redraws on every write**: subscribes to `/api/workspace/events` for that path (reuse `live-reload.ts`'s `EventSource`; add a subscription API that takes a path and a callback, independent of tabs), reads the file, compiles, replaces nodes/edges with the app's diff-and-patch (DG-12) so unchanged nodes stay put, then refits. Reduced-motion respected.
- **Never blank.** File not there yet → a quiet centred `text-meta` line "Waiting for `<path>` …" until the first write creates it. Invalid YAML → the **last good picture stays**, with one `text-meta` line at the bottom "not drawn: <first validation message>" (so the session can read the reason from the screenshot). Compiles again → line disappears.
- **Every writing MCP tool returns the URL**: `diagram_create`, `diagram_write`, `diagram_move` (new path), `compose_set`, `compose_add_nodes`, `compose_add_flows` add `view: "http://localhost:5180/#v/<path>"` (origin from the request's `Host` header, so a different port works). `diagram_read` and `workspace_tree` rows carry it too. The `author-diagram` prompt and the skill say: *"open `view` in your browser as soon as you have a path and keep it open; look after each write; fix what you see."*
- **Local-only, read-only.** The route makes no write, has no share, and nothing about it needs a server beyond the dev middleware (N2).

## Steps

1. `use-hash.ts`: `{ kind: "view"; path: string; theme?: "light" | "dark" }` for `#v/<path>[&theme=…]`; `decodePath` as `#d/`.
   **Check:** unit-ish node script or a browser console: `parseHash("#v/examples/a.yaml&theme=dark")`.
2. `app.tsx`: `route.kind === "view"` → render `<LiveView path theme />` **outside** `DiagramShell` (the shell must not mount: no keymap, no tabs, no autosave).
3. `src/panes/live-view.tsx`: reads the file via the workspace client, compiles with the existing compile path (`src/spec`), renders `CanvasShell` + the app's node/edge types with the flags above; title block and legend as `CanvasPane` does; the two status lines; subscribe in `useEffect` (unsubscribe on unmount). Fit after each patch on the next frame.
   **Check (browser):** open `#v/examples/analytics-cloud-data-gateway.yaml` → picture only; edit the file in an editor → redraws within 1 s; break the YAML → last picture + the line; fix → line gone; `&theme=dark` → dark ground.
4. `live-reload.ts`: export `watchPath(path, onChange): () => void` sharing the one `EventSource`.
5. MCP: `view` in the results listed above (`server/mcp/http.mjs` passes `req.headers.host` into `ctx`); prompt + skill + README text; the README "A first session" step 2 becomes "open the `view` URL".
   **Check:** `curl -X POST localhost:5180/mcp -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"diagram_read","arguments":{"path":"examples/analytics-cloud-data-gateway.yaml"}}}'` → result contains `view`.
6. Proof (the point of the item): in a Claude Code session with the `atlas` server connected, run `author-diagram` with three sentences, open the returned `view` URL in the built-in browser / Playwright, and record a 20-second screen capture of the diagram appearing node by node as the session writes. Store as `docs/findings/DG-70.gif`.

## Acceptance

Step 3 checks as screenshots; step 5 curl quoted; step 6 recording; `typecheck:local`, `lint:local`; local-mode smoke; no file under `packages/` changed.

## Stop conditions

`CanvasShell` has no way to disable interaction → pass the React Flow props through the existing escape hatch (`verified-apis.md` lists it) and note; if none, ask before touching the library.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-70-live-view-url.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-70
title: "Live view URL: a chrome-less, read-only `#v/<path>` that redraws as the MCP session writes — returned by every writing tool"
status: done
priority: P0
effort: S–M (1 day)
wave: 1
depends_on: [DG-21, DG-35]
blocks: []
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/routes/use-hash.ts (`#v/<path>` route)
  - apps/diagram/src/app.tsx (render the view route without the shell)
  - apps/diagram/src/panes/live-view.tsx (new)
  - apps/diagram/src/workspace/live-reload.ts (subscribe for a path without a tab)
  - apps/diagram/server/mcp/tools/workspace.mjs, compose.mjs (add `view` to results)
  - apps/diagram/server/mcp/prompts.mjs, apps/diagram/mcp/skills/atlas/SKILL.md, apps/diagram/mcp/README.md
source: maintainer 2026-09-27 22:48 — "a url the session which runs it can open and show the building process in real time. no buttons, no user interaction, a pure view of the building-up diagram"
```
