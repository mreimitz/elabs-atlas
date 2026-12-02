---
type: "Roadmap Item"
title: "Search: comments in the ranked list"
description: "Comment hits follow the same word grammar, stage ladder and evidence shape as document hits and appear as their own section of the search answer and the modal, keeping their own index and policy."
tags: ["roadmap", "DG-486"]
timestamp: "2026-12-02T14:27:16Z"
status: "done"
depends_on: ["DG-480", "DG-482"]
mcp: "in-item"
release: "unscheduled"
---

# Search: comments in the ranked list

## Goal

Comment hits follow the same word grammar, stage ladder and evidence shape as document hits and appear as their own section of the search answer and the modal, keeping their own index and policy.

## Why it matters

Decisions and open points often live in comment threads. Today they are a side list with different matching rules.

## Milestones

- [x] Comment search uses the query words and ladder of contract 2
- [x] Comment rows and thread preview per contract 4
- [x] Comment policy unchanged and proven in the DB suite

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** `server/managed/comment-search.mjs` (`createCommentSearch`, `commentQueryWords`, `commentSnippet`, `COMMENT_SEARCH_LIMITS`), migration 046 (the comment index), `scripts/integration/managed-comment-search.test.mjs` and `scripts/tests/managed-comment-search.test.mjs` (today's rules and the policy they prove); sections 2, 3, 6 and 7 of [contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) (words, matching, the ladder, evidence); `comments` in section 3 and the thread link in section 4 of [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md); the "Comments" section and the comment row in [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) section 5; state image `24-comments`.
2. **Failing tests first** in the comment search suite: the same question finds a comment by a word form the document search finds (stems), a typo is corrected with the same lexicon rule, a three-word question falls to the any stage with `missing` words, and every existing policy test still passes unchanged.
3. **Words and ladder.** Comment search uses the query words, the matching rule and the stage ladder of contract 2 in place of `commentQueryWords`' own rules; the snippet carries ranges as document evidence does. It keeps its own index (migration 046, extended only if the ladder needs a vector column: then a new migration and grants) and its own policy (`comment-policy.mjs`), unchanged.
4. **Answer.** `comments` in the search answer: thread id, document id and title, the part the thread is anchored to (type, id, label), author, state, `updatedAt`, snippet with ranges, link (the thread link, DG-207). First page only, as today.
5. **Modal.** The "Comments" section after the assets and the catalog; the comment row and the thread in the preview per build spec; Open and Open tab land on the thread.
6. **MCP.** `find` returns the same comment hits under `comments` when the caller asks for kind `comment` (or `comments: true`): argument and field in the tool schema, the `find` row of `docs/managed-mcp.md`, the guide and the skill reference, a minor step of `MCP_CONTRACT_VERSION`, `pnpm mcp:reference`. An agent that may not read a thread never sees it (the same policy as HTTP; add the case to the MCP comments suite).
7. **End checks.** `node scripts/test-managed-db.mjs --suite managed-comment-search` and the MCP comments suite; `pnpm gate`; a walk step: a word that occurs only in a comment lists the thread under "Comments" and Open lands on it.

## Inputs

- [Contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md), [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md), [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) section 5.
- State image `scripts/spikes/rs38/states/24-comments.png`.

## Decisions already taken

- Comments keep their own index and their own policy; only the grammar, the ladder and the evidence shape become the shared ones.
- Comment hits are a section of their own after assets and catalog entries, never mixed into the asset ranking.

## Boundaries

- No change to who may read a comment.
- No comment text in the document part index.

## Stop conditions

1. The shared ladder cannot run on the comment index without loading policy for more rows than the page.
2. A policy test would have to change to pass.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
