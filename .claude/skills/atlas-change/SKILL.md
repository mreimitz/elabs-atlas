---
name: atlas-change
description: Plan, implement, and verify a cross-cutting Atlas product change while preserving YAML contracts, server-side permissions, and browser evidence.
---

# Atlas change workflow

1. Read `.claude/CLAUDE.md`, `PRODUCT.md`, the relevant roadmap item and findings, and the owning code. Check `git status --short` before edits.
2. Write measurable acceptance criteria. Classify each requested capability as shipped in the hosted server, planned in a roadmap item, or a new decision. Ask the business owner only about design-changing gaps; state assumptions for bounded implementation choices.
3. Trace the affected boundaries: YAML/spec, hosted API/MCP, authoring state, canvas/lenses/stories, and offline viewer. Compare at least two material designs when appropriate, and prefer the smallest change that preserves the contract. A change to stored documents carries every hosted asset kind (`server/managed/asset-kinds.mjs`): diagram, component, catalog entry, Markdown document, Image asset, presentation, presentation template, and the profile kinds project and product, whose files only their own create makes and which the diagram and document tools refuse.
4. Implement within named files. Preserve unrelated edits, source text, published-package boundary, and read-only behavior. Update schema/API docs if a contract changes.
5. Working alone, iterate with `pnpm gate` and focused tests, plus the DB suites and walk steps the change reaches. As a builder in a batch, run only the test files you wrote or changed and name the rest in READY. The full proof belongs to the test supervisor (`.claude/CLAUDE.md`, "Checks"); report it as not run. For visible behavior, inspect the affected browser flows in both themes and relevant widths. Use an isolated checkout for any browser test that writes workspace or catalog data.
6. Report the change, why it meets acceptance, exact commands and browser evidence, remaining limitations, and any planned-platform work that was not implemented.
