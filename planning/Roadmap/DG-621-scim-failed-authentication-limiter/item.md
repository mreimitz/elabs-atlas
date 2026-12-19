---
type: "Roadmap Item"
title: "SCIM failed-authentication limiter"
description: "Requests to SCIM that carry a missing, malformed or wrong provisioning token are limited per server replica, keyed on the TCP peer address, so a guesser cannot make unbounded token lookups."
tags: ["roadmap", "DG-621"]
timestamp: "2026-12-19T20:29:25Z"
status: "planned"
priority: "P2"
mcp: "n/a: SCIM is excluded from MCP, the scim family of x-managed-mcp.exclusions (owner 2026-12-02)"
---

# SCIM failed-authentication limiter

## Goal

Requests to SCIM that carry a missing, malformed or wrong provisioning token are limited per server replica, keyed on the TCP peer address, so a guesser cannot make unbounded token lookups.

## Why it matters

Today only verified SCIM requests are limited (1200 a minute per replica); a request with a wrong token has no limit of its own and costs one hash and one indexed lookup each. The limiter was proposed on 2026-12-01 but never built; the threat model records it as open (found at DG-400's retirement, lead decision 2026-12-19).

## Milestones

- [ ] The contract's SCIM Limits line states the failed-authentication limit (attempts per peer and window, its 429 with Retry-After and the SCIM error body, per replica), and the threat model's flooding row cites it
- [ ] The adapter in server/managed/identity-port/scim.mjs counts failed authentications per TCP peer with an injectable key, refuses a peer over the limit with 429 before any token lookup, and a successful request does not reset another peer's count
- [ ] Unit tests in scripts/tests/managed-scim-adapter.test.mjs (over the limit is 429 with no lookup; peers counted apart; the window expires) fail without the change; the DB suite managed-scim still passes; the proxy caveat (one shared bucket behind a proxy) waits on the trusted-proxy decision in DG-456

## Linked research

No linked research yet.
