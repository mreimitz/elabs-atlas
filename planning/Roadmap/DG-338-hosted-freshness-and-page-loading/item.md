---
type: "Roadmap Item"
title: "Hosted freshness and page loading: conditional reads, one change stream, pages in one hop"
description: "Revision, published-document, snapshot and design-state reads answer 304 from one version statement; one server-sent event stream per tab delivers document.changed over the existing per-reader outbox filter and replaces the one-second document poll; the remaining pollers share one 30 s cadence while the page is visible; product and project pages render each section from one request after a composed resolve, with no first-load delay; and the browser remembers answers between navigations with stale-while-revalidate."
tags: ["roadmap", "DG-338"]
timestamp: "2026-11-12T22:40:13Z"
status: "active"
depends_on: ["DG-337"]
effort: "L (5 days)"
priority: "P1"
mcp: "excluded: subscribeEvents, contract x-managed-mcp exclusion \"events\", DG-330 (owner 2026-11-08)"
---

# Hosted freshness and page loading: conditional reads, one change stream, pages in one hop

## Goal

Revision, published-document, snapshot and design-state reads answer 304 from one version statement; one server-sent event stream per tab delivers document.changed over the existing per-reader outbox filter and replaces the one-second document poll; the remaining pollers share one 30 s cadence while the page is visible; product and project pages render each section from one request after a composed resolve, with no first-load delay; and the browser remembers answers between navigations with stale-while-revalidate.

## Why it matters

The open document is re-read in full every 1.3 to 1.5 s for the first minute, the product page is a chain of about 2.7 s before its pictures, and the project page waits 400 ms before asking anything (RS-28 measurements, production 2026-11-08). Established practice tells the browser cheaply that nothing changed, pushes changes to open pages, and composes a page's data per request instead of per hop. Stage 2 of the concept the owner approved on 2026-11-08: the symptoms the owner sees most. Its navigation changes land after DG-113 step 2 has folded the sidebar, or DG-113 rebases if this lands first.

## Milestones

- [x] Conditional reads: GET revisions/{rid}, published documents, snapshots and the design state accept If-None-Match; the server rechecks the session and runs today's full load and access decision, then answers 304 without sending the body (owner decision 2026-11-12, "safe version": no access decision is remembered between requests); the design state reads one generation value first and skips the state on a known tag; an unauthorized actor gets today's refusal, never 304; the document read and its If-Match write token stay unchanged. Check: contract tests for 304 and for refusal-not-304; a 304 path sends no more statements than its 200 in the stage-0 harness.
- [x] Change stream: GET /api/v1/events is mounted as server-sent events with a cursor (the last delivered outbox sequence) over listVisible, woken by an in-process outbox tail, with heartbeats under the 15 s socket timeout; it delivers document.changed only and every other type stays withheld; schema/managed-api.v1.json and docs/managed-platform-contract.md gain the route, and the slice is reviewed with negative-security tests (another actor's document never reaches the stream; catch-up from a cursor; a revoked reader stops receiving). Check: integration and contract tests; the route lands switched off in production (on in dev and tests through scripts/dev-managed.mjs) and is switched on in production only after the DG-339 event-time step closes the gap where a newly granted reader can, for up to 15 minutes, see ids, times and request ids of changes made before the grant (never content) (owner decision 2026-11-12, extending the DG-124 decision of 2026-10-10).
- [x] Client freshness: one EventSource per tab; an event naming the open document or an inline one triggers one re-read; the document poll returns only at 30 s while the stream is down; the inbox, comments, design-state and catalog-revision pollers run on one 30 s cadence when visible and stop when hidden; the lock lease stays as it is. Check: a browser proof step shows a colleague's save appearing within two seconds and no periodic document reads from an idle page (network log assertion).
- [x] Pages in one hop: GET products/{id} and projects/{id} carry what each section needs (head revision id, publication id, snapshot reference) so a section makes at most one request and sections load in parallel; inline documents load in one hop; the project page's 400 ms wait applies to later resolves only. Check: the browser proof asserts the request count per section and no first-load delay; the stage-0 harness budget for the resolve (20) holds.
- [x] Client cache: TanStack Query (author's call in RS-28) holds page reads with stale-while-revalidate and ETag revalidation; returning to a page paints from the cache; the navigation re-reads expanded folders on a route change only while the stream is down. Check: render tests; the browser proof shows a revisited product page painting without a loading screen.

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
