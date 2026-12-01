---
type: "Roadmap Item"
title: "Optional Idempotency-Key on repeated HTTP writes, emails first"
description: "Writes that today do their work twice when repeated accept an optional Idempotency-Key, starting with the ones that email people (sendShareEmail, sendDocumentShareEmail, sendInvitationEmail), then the records others see (comment threads and replies, documents, stories, folders), as recorded in docs/managed-repeated-requests.md (DG-81 step 4 review, 2026-12-01)."
tags: ["roadmap", "DG-504"]
timestamp: "2026-12-01T09:28:35Z"
status: "planned"
mcp: "in-item"
---

# Optional Idempotency-Key on repeated HTTP writes, emails first

## Goal

Writes that today do their work twice when repeated accept an optional Idempotency-Key, starting with the ones that email people (sendShareEmail, sendDocumentShareEmail, sendInvitationEmail), then the records others see (comment threads and replies, documents, stories, folders), as recorded in docs/managed-repeated-requests.md (DG-81 step 4 review, 2026-12-01).

## Why it matters

A lost answer, a proxy retry or an MCP client calling a tool again after a timeout today sends the sharing email to every recipient a second time or creates a second comment or document; the contract already keeps the first answer under a key for five writes, so the same mechanism closes the most harmful repeats.

## Milestones

- [ ] The three sharing and invitation email writes declare an optional Idempotency-Key in schema/managed-api.v1.json and the contract document; a repeat with the same key answers the first result and sends no second email (fail-without-fix test per route).
- [ ] Comment thread, reply, document, story and folder creation accept the same optional key with the same repeat behaviour; docs/managed-repeated-requests.md moves each covered write to 'Protected by the contract' and its contract test still passes.
- [ ] The matching MCP tools pass a key through to the same services (in this item), documented in docs/managed-mcp.md with a contract version bump.

## Linked research

No linked research yet.
