---
type: "Roadmap Item"
title: "Design MCP works on every draft"
description: "A design owner's AI session can create, write, add artwork to and propose any design over MCP, including a brand-new theme, story design or document design, with the same permissions as the browser and without a client reconnect."
tags: ["roadmap", "DG-546"]
timestamp: "2026-12-17T20:00:15Z"
status: "done"
mcp: "in-item"
---

# Design MCP works on every draft

## Goal

A design owner's AI session can create, write, add artwork to and propose any design over MCP, including a brand-new theme, story design or document design, with the same permissions as the browser and without a client reconnect.

## Why it matters

The 2027 corporate design update was refused at every first version (new drafts are shared, MCP writes accept only own private drafts), had no document-design write at all, and needed administrator keys; these refusals pushed two days of work into the browser.

## Milestones

- [x] MCP write and artwork verbs work on every draft its author owns, new drafts included (new drafts stay shared in Personal; decision 2026-12-06 below)
- [x] One design write verb for theme, story design and document design, with dry run
- [x] Section design owners write and propose over MCP; design writes listed after one `tools_enable` with `documents` (owner 2026-12-06); design kinds in find

## Scope

- Every new design draft (New theme, New document design, and the story design start of [DG-548](/Roadmap/completed/DG-548-design-start-empty-or-copy/item.md)) is private to its author until proposed, as copied drafts already are. If that changes what the browser shows in Personal, the alternative is an MCP check that accepts any draft the caller owns; the builder picks one and records why.
- One write verb in the `design` facade for theme, story design and document design, with `dryRun` returning diagnostics. `theme_write` and `story_template_write` stay as aliases for one contract minor, then their rows say "use design write".
- Permissions as in the browser: a section's design owners write, upload artwork and propose in that section; administrators everywhere; readers nothing.
- Design writes live in the `design` facade of the `documents` group: a design owner's client lists them after one `tools_enable` with `documents` and one reconnect (owner 2026-12-06; the always-on list has no room for the facade).
- `find` accepts the design kinds (`theme`, `story-template`, `document-design`).
- Not here: approval and the tenant default (stay in the browser, owner 2026-12-05); bulk upload ([DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md)).

## Dependencies

- None. It can start now and does not wait for the package ([DG-547](/Roadmap/completed/DG-547-theme-package/item.md)); DG-547 later extends the same write verb to packages.

## Affected interfaces

Read on 2026-12-05.

- New-design create: `server/managed/content-services.mjs` creates every new document with `visibility: "shared"`, the new theme and new document design included; the linked draft copy is `"private"` further down in the same file.
- Own-draft checks: `ownDraft` in `server/managed/mcp/design-tools.mjs` (theme and story template writes) and the artwork verbs in `server/managed/mcp/design-area-tools.mjs`. Their refusals: "this theme has no published version to draft from; change it in Atlas." and "artwork changes go into your own draft of a theme, never into a published theme".
- Document designs: `server/managed/mcp/document-write-tools.mjs` refuses every kind but `doc`; `server/managed/document-design.mjs` holds the design's own checks.
- Groups and `find`: `server/managed/mcp/tools.mjs`, `server/managed/mcp/groups.mjs`, `server/managed/mcp/document-tools.mjs`.
- Draft creation route: `server/managed/routes/copies.mjs` (`createDesignDraft`).
- Existing test that never writes into a new draft: `scripts/integration/managed-mcp-design-area.test.mjs`.

## Acceptance (pass/fail)

| # | Actor | Action | Observable result | Proof |
| --- | --- | --- | --- | --- |
| A1 ◆ | Design owner's key | New theme draft, then design write, then artwork add, then submit | Each call succeeds; the proposal holds the written text and the artwork | DB suite `managed-mcp-design-area` |
| A2 ◆ | Design owner's key | New document design draft, design write with a dry run, then a real write, then submit | Dry run stores nothing; the write stores the text; the proposal exists | DB suite |
| A3 | Design owner of the Themes section only | Design write on a document design draft | Refused, nothing stored | DB suite |
| A4 | Reader's key | Every write verb | Refused, nothing stored | DB suite |
| A5 | Browser, design owner | Create a new theme | The draft shows where it showed before, or the recorded change is visible in the screenshot set | Walk `designReviewWalk` or the item's own step |
| A6 | Any key | `find` with each design kind | Returns the readable designs of that kind | Unit and DB suite |
| A7 | Fresh client | Call design write without `tools_enable`; then list after `tools_enable` with `documents` | Call works; tool listed after the save | `managed-mcp.test.mjs` |

## MCP slice

- `design` facade gains `write` (kind-generic) and accepts design owners; `find` gains three kinds.
- Rows in `docs/managed-mcp.md`, skill reference, MCP contract next minor. The tool schema change updates the fixture hash (`managed-authoring-capabilities`).

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- Section design owners may change designs over MCP (owner 2026-12-05).
- An AI session stops at proposal; approval and the default stay in the browser (owner 2026-12-05).
- 2026-12-06, builder: the MCP accepts any draft its caller owns (`isOwnDraft` in `server/managed/mcp/design-tools.mjs`: owned and private, or owned and never published) instead of making new drafts private. Making them private would change the browser: a new theme or document design is shared in its author's Personal root, and the approval of a new document requires a shared, unlinked document (`provePublicationAudience` in `server/managed/policy.mjs`), so private new drafts could no longer be proposed into a section. The MCP check changes nothing the browser shows, so A5 holds by construction.
- 2026-12-06, builder: `proposal_approve` refuses a proposal of a theme, story design or document design (it published them before), so approval stays in the browser as the owner decided; `proposal_review` and `proposal_decide` still take a theme or document design. `design` also gains verb `read`, because a section design owner otherwise had no MCP read of a design's whole text and head revision (`theme_read` is administrators only).
- 2026-12-06, builder: `design` stays in the `documents` group. The core list measures 57,604 bytes against its ceiling of 59,440, and the facade alone is about 23,700 bytes, so it cannot join core without raising the ceiling, which the item forbids. A fresh client calls `design` by name without `tools_enable` (tools/call takes every tool; `managed-mcp.test.mjs`, "DG-546 A7"), but it is listed only after `tools_enable` names `documents`. Owner 2026-12-06: ship it so; design owners switch on `documents` once.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
