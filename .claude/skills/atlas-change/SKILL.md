---
name: atlas-change
description: Plan, implement, and verify a cross-cutting Atlas product change while preserving local mode, YAML contracts, and browser evidence.
---

# Atlas change workflow

1. Read `.claude/CLAUDE.md`, `PRODUCT.md`, the relevant roadmap item and findings, and the owning code. Check `git status --short` before edits. Translate historical `apps/diagram` references to the current standalone checkout.
2. Write measurable acceptance criteria. Classify each requested capability as shipped local behavior, an implemented managed slice, planned Internal V1 platform behavior, or a new decision. Ask the business owner only about design-changing gaps; state assumptions for bounded implementation choices.
3. Trace the affected boundaries: YAML/spec, local API/MCP, authoring state, canvas/lenses/stories, offline viewer, and future hosted adapter. Compare at least two material designs when appropriate, and prefer the smallest change that preserves the contract. A change to stored documents carries every hosted asset kind (`server/managed/asset-kinds.mjs`): diagram, component, catalog entry, Markdown document, Image asset, presentation, presentation template, and the profile kinds project and product, whose files only their own create makes and which the diagram and document tools refuse.
4. Implement within named files. Preserve unrelated edits, source text, local mode, published-package boundary, and read-only behavior. Update schema/API docs if a contract changes.
5. Iterate with `pnpm gate` and focused tests, then one `pnpm gate --full` for a completed code change. For visible behavior, inspect the affected browser flows in both themes and relevant widths. Use an isolated checkout for any browser test that writes workspace or catalog data.
6. Report the change, why it meets acceptance, exact commands and browser evidence, remaining limitations, and any planned-platform work that was not implemented.
