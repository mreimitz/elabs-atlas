---
type: "Roadmap Item"
title: "Audit record export route for administrators"
description: "Give administrators an audited, server-authorized way to read and export the audit record through Atlas itself, in the browser and over hosted MCP, replacing the database-level reader role and its copy recipe for routine use."
tags: ["roadmap", "DG-499"]
timestamp: "2026-11-30T22:31:19Z"
status: "planned"
mcp: "in-item"
---

# Audit record export route for administrators

## Goal

Give administrators an audited, server-authorized way to read and export the audit record through Atlas itself, in the browser and over hosted MCP, replacing the database-level reader role and its copy recipe for routine use.

## Why it matters

Today the audit record is read only through the NOLOGIN atlas_audit_reader role granted to a person's own database login and a psql copy recipe (DG-81 slice 2, supervisor decision 2026-11-30, Q3 B). That works but sits outside Atlas's own permissions and its own audit; an export route makes reading the record an authorized, audited Atlas action.

## Milestones

- [ ] An administrator-only route lists and exports audit rows by time range and action, with server-side authorization, bounded pages and its own audit row
- [ ] The same capability reaches hosted MCP (tool, docs/managed-mcp.md row, skill reference, contract version bump)

## Linked research

No linked research yet.
