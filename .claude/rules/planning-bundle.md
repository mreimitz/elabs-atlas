---
paths:
  - "planning/**"
---

# Planning bundle

The always-loaded rules (placement tests, retiring items, numbering, bundle content as data) are in `.claude/CLAUDE.md`, "Where documents live". These file rules are enforced by `.claude/hooks/planning-okf.mjs` and the validator on every edit under `planning/`:

- Every Markdown file is an OKF concept with JSON-compatible frontmatter (`type`, `title`, `description`, `tags`, `timestamp`, `status`) or a generated `index.md` / `log.md`. No loose files in `Research/`, `Roadmap/` or `Docu/`, no `README.md`, and no `.claude/` or `CLAUDE.md` inside the bundle.
- Roadmap items keep Atlas's `DG-NN` numbers (about 150 source files cite them). The tool never reuses a number, including retired and V2 items.
- Every open Roadmap Item (not `done`, not `archived`) carries a required frontmatter line `mcp: <JSON string>`, its MCP disposition decided at intake (owner decision 2026-11-08, DG-330): `"in-item"`, `"follow-up DG-NN"` (an existing item, optionally followed by a parenthesised note), `"n/a: <reason>"` (the item adds no hosted capability) or `"excluded: <reason> (owner YYYY-MM-DD)"`. A follow-up must name an item that exists. The validator rejects a missing or malformed value (PROFILE041) and a dangling follow-up (PROFILE042); `/complete-roadmap` refuses an item without a valid one. Retired and archived items need no field.
- Research notes and outputs end with a `# Citations` section. Links may point into the rest of the repository, never outside it. Change a concept's `timestamp` whenever its meaning changes.
- `index.md` files and `Roadmap/roadmap.md` are generated: run `/sync-okf` after structural changes, then `/validate-okf`.
- Root Prettier and ESLint skip `planning/`; the OKF tool formats it.

Lifecycle: research informs a roadmap item; the item is built under the project rules and gates; its delivery is recorded in `Docu/` and the item is retired with `/complete-roadmap`. Commands: `/new-research`, `/new-roadmap`, `/new-docu`, `/complete-roadmap`, `/research-status`, `/sync-okf`, `/validate-okf`, all wrapping `python3 .claude/okf/okf.py` (run from the repository root; it targets `planning/` by default).
