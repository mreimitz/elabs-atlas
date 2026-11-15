---
type: "Roadmap Item"
title: "MCP first-class client experience"
description: "An AI client that follows Atlas's own guidance finishes every common task on the default tools with small context, sees what it drew, gets answers it can act on without guessing, can retry safely, and cannot place content where Atlas says it does not belong."
tags: ["roadmap", "DG-343"]
timestamp: "2026-11-12T14:12:00Z"
status: "planned"
depends_on: ["DG-334"]
effort: "L (5 days)"
priority: "P1"
mcp: "in-item"
---

# MCP first-class client experience

## Goal

An AI client that follows Atlas's own guidance finishes every common task on the default tools with small context, sees what it drew, gets answers it can act on without guessing, can retry safely, and cannot place content where Atlas says it does not belong.

## Why it matters

The end-to-end review of 2026-11-12 (docs/findings/2026-11-12-mcp-end-to-end-review.md) measured 51 to 254 KB of tool listing and 42 to 71 KB per guide section, a core group that cannot finish the guide's own diagram flow, renders the client cannot see, generic validation messages, silently cut catalog results, duplicate creates on timeout, and a diagram approved into the top of Public/Projects although that section is advertised for projects only. Owner decision 2026-11-12: fix the written guidance at once (DG-333) and plan the server work here; the top of Public/Projects takes only projects.

## Milestones

- [ ] Core finishes the flow: every tool the served guide, the server instructions and the author-diagram prompt name for a diagram, document or story task is in core, or the text names its group and that one tools_enable plus a reconnect is needed; keys created before contract 1.36.0 (they list every group) are measured and their move to core is put to the owner. Check: a test that every tool named in guide start/write and the prompts is in core or carries its group; tools/list size per group recorded.
- [ ] Smaller context: every guide section under 20 KB (today 42 to 71 KB), the shared rules served once per section instead of repeated; whether text content can shrink when structuredContent is present is measured against Claude Code and Claude Desktop before it changes (the MCP specification asks for the serialized JSON in text for older clients). Check: a size test per guide section; the measurement recorded in this item.
- [ ] Visible results: diagram_render returns an image content block (and a short-lived link), and story_render's imageUrl opens without the bearer key for a short time; the guide's render section says how a client without a browser checks its work. Check: unit tests on the result shape; one MCP walk step reads the image.
- [ ] Answers a client can act on: validation diagnostics carry the offending value and the allowed values where safe; find catalog returns a cursor or a total with truncated; diagram_create, document_create and proposal_submit return the etag and revision; precondition-failed carries the current etag; 429 carries retryAfterSeconds; the error code list of find and TOOL_ERROR_CODES match the codes the tools return; diagram_read on another kind answers a hint naming the right tool. Check: unit tests per change.
- [ ] Safe retries and honest annotations: every create and write tool accepts an idempotencyKey and replays the first answer for the same key; idempotentHint is set where true; image_create is open-world and workspace_tree and personal_get are no longer marked read-only while they create the Personal area (or stop creating it). Check: a DB test of a repeated create with one key; the annotation test extended.
- [ ] Placement: the top of Public/Projects takes only a project (owner decision 2026-11-12), refused at create, move, copy, proposal submit and approval, as workspace_tree already advertises; a revision already in a pending proposal is refused a second one. Check: DB tests for each refused path and for a project still accepted; the MCP refusal names the rule.
- [ ] Coverage test without blind spots: a browser route outside the contract needs an operation or a recorded exclusion; a planned entry's item must name its operations; catalog curation, profile and exported files stay excluded by owner decision 2026-11-12 and are recorded as such. Check: the two scratch changes of the review (an unlisted route, a planned entry pointed at an unrelated item) fail the test.
- [ ] Timeouts proven (from DG-332, 2026-11-12): a DB test where a read call past its deadline answers `timed-out`, stops its database work and frees its in-flight slot; component_list reads its summaries in one batch instead of up to four transactions. Check: the DB test and a statement count in managed-mcp-call-cost.test.mjs.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
