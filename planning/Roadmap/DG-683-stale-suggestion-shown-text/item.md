---
type: "Roadmap Item"
title: "Every stale suggestion is approved as the text shown"
description: "Approving a suggestion made on an older version always names the text the approver was shown, and is refused when the result has changed since."
tags: ["roadmap", "DG-683"]
timestamp: "2027-01-01T04:13:56Z"
status: "planned"
milestone: "Now"
mcp: "in-item"
---

# Every stale suggestion is approved as the text shown

## Goal

Approving a suggestion made on an older version always names the text the approver was shown, and is refused when the result has changed since.

## Why it matters

For suggestions without a redraw the check is optional today, so an approver can publish a merged text that differs from the one they read.

## Milestones

- [ ] Approving a stale suggestion without the shown text's fingerprint is refused, in the browser and through MCP
- [ ] The browser sends the fingerprint for every stale suggestion and loads the new result after a refusal

## Linked research

No linked research yet.
