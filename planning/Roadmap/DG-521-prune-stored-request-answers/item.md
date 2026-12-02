---
type: "Roadmap Item"
title: "Prune stored request answers and guard the mailer and sign-in engine addresses"
description: "Stored request answers (idempotency_results) are deleted after a stated replay window, and the running mailer and the enterprise single sign-on engine reach only addresses the connection-test address guard allows."
tags: ["roadmap", "DG-521"]
timestamp: "2026-12-02T08:01:43Z"
status: "active"
mcp: "n/a: hardens existing mail, sign-in and request-replay paths; no new hosted capability"
---

# Prune stored request answers and guard the mailer and sign-in engine addresses

## Goal

Stored request answers (idempotency_results) are deleted after a stated replay window, and the running mailer and the enterprise single sign-on engine reach only addresses the connection-test address guard allows.

## Why it matters

Two DG-64 findings (2026-12-01) left outside its retirement scope: stored request answers grow for ever and keep a per-person footprint, and an administrator or a DNS change after a passing connection test can point a mail send or an enterprise sign-in at loopback, link-local, metadata or internal addresses (blind server-side requests). See DG-64 log.md, the two Finding bullets of 2026-12-01.

## Milestones

- [x] Replay window stated in docs/managed-repeated-requests.md (no shorter than 24 hours; lead proposal 7 days for MCP clients); after it a repeat with the same key is a new request
- [x] A migration lets the jobs role (not the runtime role) delete idempotency_results rows older than the window, and a daily bounded-batch pruning job runs on the run-due trigger (DG-403)
- [x] A DB test: a row inside the window still replays, a row outside it is gone, and the runtime role still cannot delete
- [x] The SMTP connection resolves through checkedHostAddress and connects to the checked IP with servername, under the ATLAS_PROBE_PRIVATE_NETWORKS policy, with tests in the style of managed-probe-address-guard
- [x] The enterprise single sign-on plugin fetches discovery, keys and token endpoint through a guarded fetch, or the item records why it cannot, with a test
- [x] The threat-model rows for stored request answers and connection probes cite the new tests instead of naming the gap

## Progress

- 2026-12-02 (branch wp/DG-521, base db79426d): all six milestones built; the lead's READY goes to the supervisor, who lands it and retires the item with `/complete-roadmap`. Two deviations from the milestone text, both approved by the supervisor and recorded in [log.md](log.md): no jobs database role exists, so the delete runs through a SECURITY DEFINER function the runtime may only execute (milestone 2); the single sign-on guard wraps the global fetch inside a request scope rather than passing a fetch option, which the plugin does not take (milestone 5).

## Known gaps

- When the address guard refuses the single sign-on user-info request, the engine answers 500 with an empty body instead of the error redirect the other refusals give: the plugin rethrows a user-info failure, the same answer as any user-info network failure before this item. No session or user is created. The retirement records it in Docu; no fix in DG-521 (supervisor, 2026-12-02).

## Linked research

No linked research yet.
