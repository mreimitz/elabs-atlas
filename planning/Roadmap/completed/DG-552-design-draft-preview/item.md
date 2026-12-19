---
type: "Roadmap Item"
title: "Preview real content against a draft design"
description: "Before publishing, a design owner and their AI session render chosen real stories, documents, diagrams and illustrations against a draft package in light and dark, as page images or PDF, and see the version the change needs."
tags: ["roadmap", "DG-552"]
timestamp: "2026-12-19T13:12:05Z"
status: "done"
depends_on: ["DG-547"]
mcp: "in-item"
---

# Preview real content against a draft design

## Goal

Before publishing, a design owner and their AI session render chosen real stories, documents, diagrams and illustrations against a draft package in light and dark, as page images or PDF, and see the version the change needs.

## Why it matters

Content renders with published designs only, so the 2027 update built throwaway local servers to see a draft, made PDFs by browser print after the server PDF failed (422), and learned version rules only at approval.

## Milestones

- [x] Draft render of stories, documents, diagrams and illustrations, light and dark, browser and MCP
- [x] Owner-kept sample set used by preview and impact report
- [x] Version advice in the dry run; server PDF works for draft designs

## Scope

- Render chosen real content against a draft package, light and dark, as page images or PDF, in the browser and over MCP: stories, documents, standalone and embedded diagrams, illustrations.
- The design owner keeps a sample set per package; the impact report uses it too (the template review stories planned in [DG-227](/Roadmap/completed/DG-227-mcp-tools-spec-guide/item.md) become this set).
- The dry run reports the version the change needs ("this needs a major release") before approval.
- The server PDF works for draft designs; the 422 `render-failed` of the 2027 update is reproduced first and fixed.
- A preview never changes the published view or any default.

## Dependencies

- [DG-547](/Roadmap/completed/DG-547-theme-package/item.md): preview is of a package draft.

## Affected interfaces

Read on 2026-12-05.

- Resolution of the design a render uses: `server/managed/design-resolution.mjs`.
- Rendering: `server/managed/story-render.mjs`, `server/managed/render-service-client.mjs`, `server/managed/render-jobs.mjs`.
- Impact samples: `server/managed/design-impact.mjs`.
- Version advice: `server/managed/design-versions.mjs` (`requiredBump`, `suggested`).

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| V1 | Preview three stories, three documents and two diagrams against a draft, light and dark | Images and PDFs show the draft; published views unchanged | Walk and DB suite |
| V2 ◆ | Server PDF of a document on a draft design | Succeeds (the 2027 case reproduced first) | DB suite |
| V3 | Breaking change in the draft | Dry run says a major release is needed | Unit and DB suite |
| V4 | Design owner's key: preview over MCP | Same images as the browser, opened with the key (owner yes 2026-12-18) | Unit (route, MCP) and DB suite |
| V5 | Reader without access to a sample | Sample skipped and named as unreadable | DB suite |

## MCP slice

- `design` verb `preview` (package draft, sample set, scheme, format). Rows, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- An AI session goes as far as proposal, preview and impact report (owner 2026-12-05).

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
