---
type: "Roadmap Item"
title: "MCP file import into a Personal draft"
description: "An AI client imports a PDF or an Office file into the person's Personal draft through the same convert service and the same import as the app's Import a file."
tags: ["roadmap", "DG-453"]
timestamp: "2026-11-24T05:56:08Z"
status: "planned"
mcp: "in-item"
---

# MCP file import into a Personal draft

## Goal

An AI client imports a PDF or an Office file into the person's Personal draft through the same convert service and the same import as the app's Import a file.

## Why it matters

DG-388 ships the import in the app. An MCP call is answered within 11 seconds, while one conversion takes from seconds to several minutes, so a tool that waits for the conversion would usually time out; the MCP import needs its own shape for long conversions before it is offered.

## Milestones

- [ ] Design for conversions longer than the MCP call budget (for example a started import and a status read), agreed with the owner
- [ ] MCP: an import by bytes or by address following the upload pattern of DG-313 (the address fetch accepting the four file types), making the same private draft as the app's import, documented in docs/managed-mcp.md with a contract bump
- [ ] The planned coverage entry for the file import operations (x-managed-mcp.exclusions.planned) is replaced by the tool

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)
