---
type: "Research Topic"
title: "Document Media folder: storage, contract and upload dialog"
description: "Define how each Markdown document gets its own Media folder of pictures with sub-folders, how several pictures are uploaded with visible progress and filed, how a paste stays instant with a notice, and how the sidebar and explorer show a document's Media, with picture bytes kept in the server's asset store."
tags: ["research", "RS-13"]
timestamp: "2026-10-17T14:22:12Z"
status: "done"
---

# Document Media folder: storage, contract and upload dialog

## Objective

Define how each Markdown document gets its own Media folder of pictures with sub-folders, how several pictures are uploaded with visible progress and filed, how a paste stays instant with a notice, and how the sidebar and explorer show a document's Media, with picture bytes kept in the server's asset store.

## Why now / what it feeds

The owner tried picture upload (DG-145) on 2026-10-17 and asked for a proper upload dialog, a per-document Media folder visible in the sidebar, and feedback while uploading; DG-157 carries the work and needs a storage design and API contract first.

## Scope

**In:** Storage designs compared; database migration and backfill; API routes and refusals; save and read rules for Media pictures; client upload transport with progress; upload dialog; paste notice; sidebar and explorer expansion; owner decisions; task split.

**Out:** Videos (room is left in the model, bytes would need another store); a per-document byte quota; thumbnails; MCP tools for Media; removing unused uploads (DG-151); the Blocks folder itself (DG-165).

## Deliverable

A concept output with compared designs, the contract draft and the task split, plus the owner decision note of 2026-10-17, feeding DG-157.

## Success criteria

Every owner decision of 2026-10-17 on Media is recorded; each claim about current code cites a repository file; at least two storage designs are compared with a recommendation; the API routes, permissions and refusals are specified; pnpm planning:check passes.
