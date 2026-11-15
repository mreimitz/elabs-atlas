---
type: "Research Topic"
title: "Hosted MCP review and parity workflow"
description: "Establish, with evidence, why the hosted MCP server produces weak results for LLM clients (surface size, search and reference resolution, latency, error design, guidance and skills, UI capability gap) and define the workflow that keeps MCP part of every feature change."
tags: ["research", "RS-29"]
timestamp: "2026-11-08T00:40:23Z"
status: "active"
---

# Hosted MCP review and parity workflow

## Objective

Establish, with evidence, why the hosted MCP server produces weak results for LLM clients (surface size, search and reference resolution, latency, error design, guidance and skills, UI capability gap) and define the workflow that keeps MCP part of every feature change.

## Why now / what it feeds

Users report that references are not found, search is slow and the interaction is too complex for high-quality output; stories (DG-227) are about to add more tools on top of a 127-tool surface; no rule, template, test or review step requires MCP coverage today.

## Scope

**In:** The hosted MCP endpoint and its tool registry, server-side guidance and spec guides, the search and reference services it uses, rate and read budgets, the shipped skills and authoring package, the API contract coverage by MCP tools, the planning and review process hooks, and 14 days of production telemetry.

**Out:** The retiring local MCP server and local mode; HTTP routes and the web UI themselves except as the parity baseline; announcement tools (owner exclusion 2026-11-03); implementing any fix; running proof gates.

## Deliverable

A ranked analysis report with evidence for the owner, a design-option comparison for the tool surface, and a set of briefed roadmap items for the follow-up work, including the process hooks.

## Success criteria

Every finding carries file-level or telemetry evidence; the UI-versus-MCP gap is quantified from the contract; at least two design options are compared where trade-offs exist; the owner's open decisions are listed and recorded; follow-up roadmap items exist with measurable acceptance criteria.
