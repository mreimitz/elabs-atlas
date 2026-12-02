---
type: "Roadmap Item"
title: "Prune stored request answers and guard the mailer and sign-in engine addresses"
description: "Stored request answers (idempotency_results) are deleted after a stated replay window, and the running mailer and the enterprise single sign-on engine reach only addresses the connection-test address guard allows."
tags: ["roadmap", "DG-521"]
timestamp: "2026-12-02T08:01:43Z"
status: "planned"
mcp: "n/a: hardens existing mail, sign-in and request-replay paths; no new hosted capability"
---

# Prune stored request answers and guard the mailer and sign-in engine addresses

## Goal

Stored request answers (idempotency_results) are deleted after a stated replay window, and the running mailer and the enterprise single sign-on engine reach only addresses the connection-test address guard allows.

## Why it matters

Two DG-64 findings (2026-12-01) left outside its retirement scope: stored request answers grow for ever and keep a per-person footprint, and an administrator or a DNS change after a passing connection test can point a mail send or an enterprise sign-in at loopback, link-local, metadata or internal addresses (blind server-side requests). See DG-64 log.md, the two Finding bullets of 2026-12-01.

## Milestones

- [ ] Replay window stated in docs/managed-repeated-requests.md (no shorter than 24 hours; lead proposal 7 days for MCP clients); after it a repeat with the same key is a new request
- [ ] A migration lets the jobs role (not the runtime role) delete idempotency_results rows older than the window, and a daily bounded-batch pruning job runs on the run-due trigger (DG-403)
- [ ] A DB test: a row inside the window still replays, a row outside it is gone, and the runtime role still cannot delete
- [ ] The SMTP connection resolves through checkedHostAddress and connects to the checked IP with servername, under the ATLAS_PROBE_PRIVATE_NETWORKS policy, with tests in the style of managed-probe-address-guard
- [ ] The enterprise single sign-on plugin fetches discovery, keys and token endpoint through a guarded fetch, or the item records why it cannot, with a test
- [ ] The threat-model rows for stored request answers and connection probes cite the new tests instead of naming the gap

## Linked research

No linked research yet.
