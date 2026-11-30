# Atlas workspace

This folder was the document store of Atlas's file-based local mode (plan
`planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md`, V5/V6). DG-113 removed that mode and its
`/api/workspace/*` middleware; hosted Atlas keeps documents in its database and seeds the
starter content from here. Everything here is plain YAML, versioned by Git like the rest of the repo.

## What lives here

- `components/` — reusable sub-diagrams. Any diagram becomes a component by moving it here.
- `examples/` — the four v1 example diagrams (moved from `src/examples/` in DG-21).
- Any other folder you create — free-form folders of diagrams (`customers/acme/…`).
- `<name>.thumb.png` beside a diagram — its thumbnail, written by the app after a clean
  autosave (a 480×270 PNG, light theme, about 25 KB). Versioned with the diagram.

## The two rules

1. **A reference resolves from the workspace root.** `ref: ws/<folder>/…/<file name>` on a
   node points at `<folder>/…/<file name>.yaml` from here — any diagram in the workspace
   can be named; `components/` is just the one folder that cannot be moved or trashed.
2. **`_trash/` is where deleted files go, and it is git-ignored.** Deleting a diagram or a
   folder moves it to `_trash/<timestamp>-<name>`; nothing is ever removed from disk by the
   app. Empty `_trash/` yourself when you are sure.

## How saving works

The file is the truth: the app autosaves the editor text 800 ms after the last change, even
when it does not compile. An edit made in another editor (or by an LLM session through the
MCP server) reloads in the open tab. Versions come from `git log` for the file.
