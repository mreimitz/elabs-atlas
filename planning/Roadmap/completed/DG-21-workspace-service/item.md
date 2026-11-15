---
type: "Roadmap Item"
title: "Workspace service: Vite dev middleware, workspace/ folder, autosave, versions, live reload"
description: "Workspace service: Vite dev middleware, workspace/ folder, autosave, versions, live reload"
tags: ["roadmap","DG-21","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2–3 days)"
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3, V5, V6, §9.1–9.2"
---


# DG-21 Workspace service

Read the plan V5/V6 and `docs/verified-apis.md`. This item is the ground everything else stands on; keep the API small and boring.

## Finding

- v1 persistence is files + URL hash (`src/io/files.ts`, `share-url.ts`); examples are bundled in `src/examples/*.yaml`. There is no notion of a document identity beyond the text.
- Vite dev server plugins may add Connect middleware via `configureServer(server)` (`server.middlewares.use(path, handler)`) and push events over SSE; the app is dev-only (D14), so a dev middleware is the whole backend. `git log` via `child_process.execFile` gives Versions when `workspace/` is inside the repo (it is).
- Decisions: `workspace/` with a mandatory `components/` root and free-form folders; autosave; Versions from Git; thumbnails saved beside diagrams; deletion = move to `_trash/` (never `rm`, matching the device rule the maintainer runs under).

## Steps

0. **Contract, not just middleware (P7, P9):** write `server/contract.md` — every endpoint, its request/response shapes and error codes — and a `session` endpoint that returns the built-in local admin user with all permissions. The future `apps/atlas-server` implements this file; the app reads `VITE_ATLAS_MODE` (`local` default) for its base URL only.


1. `server/workspace-fs.mjs` (Node ESM, no deps): `ROOT = path.resolve(__dirname, "../workspace")`; `safe(rel)` rejects `..`, absolute paths and symlinks outside ROOT; functions `list()` → `{ folders: [...], files: [{ path, title, kind: "diagram"|"component", mtime, size, hasThumb }] }` (title parsed from the YAML `title:` line with a regex, no YAML dep server-side), `read(rel)`, `write(rel, text)` (atomic: write `.tmp` then rename), `mkdir(rel)`, `move(from, to)`, `trash(rel)` (→ `_trash/<timestamp>-<name>`), `writeThumb(rel, svg)` (→ `<name>.thumb.svg`), `versions(rel)` (`git log --format=%H%x1f%ad%x1f%s --date=iso -n 30 -- <file>`), `readVersion(rel, sha)` (`git show sha:path`).
   **Check:** a node one-liner calls `list()` and prints the four examples after step 5.
2. `server/workspace-plugin.mjs`: Vite plugin `atlasWorkspace()` with `configureServer`: routes `GET /api/workspace/tree`, `GET /api/workspace/file?path=`, `PUT /api/workspace/file?path=` (body text), `POST /api/workspace/mkdir|move|trash|thumb`, `GET /api/workspace/versions?path=`, `GET /api/workspace/version?path=&sha=`, `GET /api/workspace/events` (SSE; `chokidar` is a Vite dependency — use `server.watcher.add(ROOT)` and its `change/add/unlink` events, filtered to ROOT, debounced 100 ms, emitting `{ type, path }`). JSON errors `{ error }` with 400/404/500. Register in `vite.config.ts`.
   **Check:** `curl localhost:5180/api/workspace/tree` returns JSON; `curl -X PUT … -d 'title: x'` creates a file; editing a file in Finder emits an SSE event (watch with `curl -N`).
3. `workspace/`: move `src/examples/*.yaml` to `workspace/examples/` (keep `src/examples/index.ts` as a thin list of paths for the "New from template" flow; DG-23), create `components/.gitkeep`, `README.md` (what lives here, the two rules: `components/` is the only `use:` root; `_trash/` is git-ignored).
4. `src/workspace/client.ts`: typed functions mirroring step 2; `src/workspace/workspace-store.ts` (`createStore`): `tree`, `recents` (from `localStorage`, last 12 paths — the only browser state), `current: { path, mtime } | null`, `dirty`, `versions`; actions `refreshTree`, `open(path)` (reads → `diagramActions.load(text, path)`), `create(folder, title)`, `rename`, `move`, `trash`, `loadVersions`, `restore(sha)`.
5. `src/workspace/use-autosave.ts`: subscribes to `diagramStore.text`; 800 ms after the last change writes via `PUT` when `current.path` is set and the compile has no **errors** (warnings are fine — never persist a file that does not parse? No: persist always, the text is the truth; only skip the thumbnail when it does not compile); on success updates `mtime`, toasts nothing (a subtle "Saved" `text-meta` in the top bar, DG-22), on failure toasts an error once.
6. `src/workspace/live-reload.ts`: `EventSource("/api/workspace/events")`; on `change` of the current path with an `mtime` newer than ours and no local dirty state → reload silently; if dirty → toast "Changed on disk" with Reload/Keep; on `add/unlink/change` elsewhere → `refreshTree()`; DG-26 subscribes for component changes.
7. `diagram-store.ts`: add `path: string | null` to state and `load(text, path)`; `files.ts`: rename Open/Save to Import (`.yaml` → new workspace file in the current folder) / Export (download).
8. Thumbnail: after a successful autosave when the compile is clean, render the current canvas to SVG via DG-17's exporter at 480×270, light theme, and `POST /thumb`. Throttle to once per 10 s.
9. Browser: open the app → it lists `examples/` (DG-22 shows the tree; until then a temporary list in the sidebar's Examples group reads the tree) → open a diagram → edit → wait 1 s → the file on disk changed (`git diff`) → edit the file in another editor → the app reloads it → `versions` returns commits. Record.

## Acceptance

- Step 2 curl checks quoted; step 9 recording; `git status` shows `workspace/examples/*.yaml` moved and `_trash/` ignored; no file under `packages/` changed.
- Path traversal attempt (`?path=../../package.json`) returns 400.

## Test / gate

**Local-mode smoke (P9), mandatory:** from a clean checkout, `pnpm --filter @elabs-ai/diagram dev` with no server, no credentials, no network → Home opens, a diagram opens, an edit autosaves to `workspace/`, lens switch, present and export work. Quote the run.


Steps 2 and 9; `typecheck:local`, `lint:local`.

## Stop conditions

`server.watcher` cannot watch outside Vite's root (it can — `workspace/` is inside the app) · SSE blocked by the dev proxy → fall back to 3 s polling of `/tree` with an `etag`, note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-21-workspace-service.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-21
title: "Workspace service: Vite dev middleware, workspace/ folder, autosave, versions, live reload"
status: done
priority: P0
effort: M (2–3 days)
wave: 0
depends_on: []
blocks: [DG-22, DG-23, DG-24, DG-26]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/vite.config.ts (register the plugin)
  - apps/diagram/server/workspace-plugin.mjs (new — Vite plugin: middleware + watcher)
  - apps/diagram/server/workspace-fs.mjs (new — path safety, list/read/write/move/trash, thumbnails, git log)
  - apps/diagram/workspace/README.md (new)
  - apps/diagram/workspace/components/.gitkeep (new)
  - apps/diagram/workspace/examples/*.yaml (new — the four v1 examples moved here)
  - apps/diagram/src/workspace/client.ts (new — typed fetch client)
  - apps/diagram/src/workspace/workspace-store.ts (new — tree, recents, dirty, versions)
  - apps/diagram/src/workspace/use-autosave.ts (new)
  - apps/diagram/src/workspace/live-reload.ts (new — SSE subscription)
  - apps/diagram/src/state/diagram-store.ts (document identity = workspace path)
  - apps/diagram/src/io/files.ts (Open/Save become Import/Export)
  - apps/diagram/.gitignore (`workspace/_trash/`)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §3, V5, V6, §9.1–9.2
```
