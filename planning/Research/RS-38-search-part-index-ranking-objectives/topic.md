---
type: "Research Topic"
title: "Search: part index, ranking and the four search objectives"
description: "What must Atlas search become so that people and MCP agents find the right asset, part or passage in well under 100 ms, ranked by relevance, for four distinct objectives (jump to, find in content, reference lookup, agent retrieval), while keeping PostgreSQL as the one store and authorization on the server?"
tags: ["research", "RS-38"]
timestamp: "2026-11-30T10:21:02Z"
status: "active"
---

# Search: part index, ranking and the four search objectives

## Objective

What must Atlas search become so that people and MCP agents find the right asset, part or passage in well under 100 ms, ranked by relevance, for four distinct objectives (jump to, find in content, reference lookup, agent retrieval), while keeping PostgreSQL as the one store and authorization on the server?

## Why now / what it feeds

Owner review 2026-11-30: search is a core capability for the interface and for agents, and today it is a substring filter. A review of the code, the local instance and the hosted MCP found story slides not indexed, content hits unranked and buried, no typo or word-form tolerance, a cost that grows with the number of hits, and an MCP find that returns no evidence. The owner agreed with the verdict; this topic feeds the contracts and the roadmap items for the coding agent, and the redesign of the search modal.

## Scope

**In:** The search index (what is indexed, per part), ranking, query tolerance, authorization of a search, the search API and the MCP find contract, the four objectives and their entry points (command palette, search view, reference picker, MCP), the search modal's design, comment search, the measured baseline and the target numbers, a benchmark of market leaders.

**Out:** An external search engine as a required dependency; any model call inside Atlas (embeddings are an optional deployment capability, decided separately); search inside one open document (the editor's find); directory and people search; the catalog's own in-memory lookup rules; audit and analytics of searches; realtime index streaming.

## Deliverable

A concept paper with the review findings and decisions, three contracts with fixtures (part index, ranking and query, search API and MCP), a runnable proof of the ranking query against the fixtures, an interactive prototype of the search modal, and a proposed order of work packages for the owner to approve before roadmap items are allocated.

## Success criteria

Every review finding maps to a rule in a contract; each rule carries a number or a fixture a test can check; the ranking query passes the fixtures on a real PostgreSQL engine; the owner can judge the modal by opening the prototype; open decisions are listed with a recommended default.
