---
type: "Research Topic"
title: "Hosted read path: authorization, read budgets, freshness and page loading, validated against best practice"
description: "Rethink how the hosted server authorizes and reads data, bounds reads and keeps open pages fresh, and validate that concept against established patterns for multi-user document workspaces."
tags: ["research", "RS-28"]
timestamp: "2026-11-08T10:09:06Z"
status: "active"
---

# Hosted read path: authorization, read budgets, freshness and page loading, validated against best practice

## Objective

Rethink how the hosted server authorizes and reads data, bounds reads and keeps open pages fresh, and validate that concept against established patterns for multi-user document workspaces.

## Why now / what it feeds

Production is slow (measured 2026-11-08): a page costs 50 to 300 sequential database statements at 2.2 ms each, the open document is re-read every second, and the owner asked for a validated rethink of the whole concept instead of more incremental fixes.

## Scope

**In:** The hosted server's read services, facts loader, read budgets, repositories, conditional requests and event stream; the hosted client's page loading, polling and caching; the production and local measurements of 2026-11-08.

**Out:** Policy semantics (who may see what), the write path, Azure sizing, the retiring local mode and any user-interface design.

## Deliverable

A decision-oriented research output: the current concept, a validation table against established practice, a target concept with plain-language options for the owner and a delivery order; plus a measurement note and a source reference.

## Success criteria

The owner can choose a target concept from plain-language options; every statement about current code names its file; every best-practice claim cites a source; the target states measurable statement budgets per route.
