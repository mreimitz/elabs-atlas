---
type: "Roadmap Item"
title: "Search: MCP find with evidence"
description: "The MCP tool find returns ranked items with their evidence parts, stage, corrected word and a hint, and takes mode, partTypes, tags, dates and area, as the MCP half of contract 3 of RS-38 defines."
tags: ["roadmap", "DG-481"]
timestamp: "2026-12-06T19:29:22Z"
status: "done"
depends_on: ["DG-480"]
mcp: "in-item"
release: "unscheduled"
---

# Search: MCP find with evidence

## Goal

The MCP tool find returns ranked items with their evidence parts, stage, corrected word and a hint, and takes mode, partTypes, tags, dates and area, as the MCP half of contract 3 of RS-38 defines.

## Why it matters

Agents are first-class users of search. They need the passage and its part id in one call, and a clear signal when a result is a fallback, without spending tokens on re-reading documents.

## Milestones

- [x] find arguments and item fields per contract 3 section 5
- [x] Tool contract version raised; docs/managed-mcp.md row, guide and skill reference updated
- [x] Fixture cases agree between HTTP and MCP; token budget holds

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** Section 5 of [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (arguments, item fields, token budget, hints); `server/managed/mcp/document-tools.mjs` (the `find` tool, `findFacade`, `rankedPage`, `documentRank`, `directiveLine`); `server/managed/mcp/authoring-capabilities.mjs` (`MCP_CONTRACT_VERSION`, 4.15.0 today); the `find` row of `docs/managed-mcp.md`; `.claude/rules/` for MCP and the working agreement on MCP reach (DG-330).
2. **Failing test first.** In the MCP suite that covers `find` (`ls scripts/integration | grep managed-mcp`, pick the one that calls `find`), add: the fixture cases of `tests/fixtures/search/cases.json` through `find` agree with the HTTP answer on first item, `stage`, `corrected` and first part; an item with two parts stays under 120 tokens and ten items under 1,500 (count with the suite's existing token counter, `managed-mcp-call-cost` shows how); `snippets: false` returns no snippet.
3. **Arguments.** `mode` (`all` default, `any`), `partTypes`, `dateField`, `from`, `to`, `area`, `tags`, `snippets` (default true), `timeline` (default false). Unknown values are refused with the tool's existing argument error.
4. **Items.** Each item gains `state`, `updatedAt`, `createdAt`, `owner`, `tags`, `match`, `missing`, `parts` (`type`, `id`, `label`, `snippet`), where `parts[].id` is the id `document_block_get`, an include's `part=` and a diagram `focus` take. The answer gains `stage`, `corrected`, `capped` and `hint`. Hints are the fixed strings of the contract, chosen by stage; a hint never contains a word the caller did not send, except `corrected`.
5. **Replace the ranking.** `find` reads the ranked service of DG-480; `rankedPage` and `documentRank` are deleted when nothing else calls them (grep first). Verb `search` with `partTypes` is the reference objective: items are parts with their `directive`. Catalog entries keep their own stream and their share of the page (DG-331), after a document of the same tier.
6. **Contract and words.** Raise `MCP_CONTRACT_VERSION` by a minor step; update the `find` row in `docs/managed-mcp.md`; describe `mode`, `parts` and `hint` in the guide's `find` step (`server/managed/mcp/guide.mjs`) and the skill reference; run `pnpm mcp:reference` and commit what it regenerates. Set this item's `mcp:` evidence in the READY note (tool, arguments, documented row, version).
7. **End checks.** The MCP suite of step 2 with `--suite`; `pnpm gate`; from an MCP client against `pnpm dev`: `find` for a sentence that only occurs in a story slide returns the story with the slide as its first part. Each new test has fail-without-fix proof.

## Inputs

- [Contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md), section 5 (binding) and section 4 (links).
- `tests/fixtures/search/cases.json`.

## Decisions already taken

- PostgreSQL stays the search engine. Atlas calls no model and stores no model key, so there is no embedding or vector leg (concept D9; open point O2, default taken, not yet confirmed by the owner).
- Word forms: `simple` tokens plus `english` stems; a pack may add `german` (O1, default taken, not yet confirmed).
- A stage ranks the newest 1,000 matches (O6), fragments are a fallback only (O7), and the kinds `catalog-entry`, `theme`, `document-design` and `story-template` stay out of content results unless asked for by kind (O8). Defaults taken, not yet confirmed.
- Owner, 2026-11-30: kind tabs with counts, catalog entries after assets, the "Your copy" label, the timeline with the Updated/Created switch, owner avatars on rows, the tags chip and tags on the preview, Open and Open tab.
- Agents get the lexical ranked search only. A semantic leg is revisited with recall numbers from this item, not built here.

## Boundaries

- No new tool: `find` grows. No browser change.
- Atlas calls no model.

## Stop conditions

1. The token budget cannot hold with the fields the contract lists.
2. A consumer of `find` that is not in this repository depends on a field that would change meaning (new fields are additions; nothing is renamed).

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
