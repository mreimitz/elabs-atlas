---
type: "Roadmap Item"
title: "managed-search DB suite stores a 1.2 MB scalar the write bound now refuses"
description: "The managed-search DB suite passes again: its security-review case for bounded page matching stores the largest text a document can hold within the write bounds, so it still proves a page never matches both large documents."
tags: ["roadmap", "DG-450"]
timestamp: "2026-11-23T23:32:15Z"
status: "done"
mcp: "n/a: DB test fix, no hosted capability"
---

# managed-search DB suite stores a 1.2 MB scalar the write bound now refuses

## Goal

The managed-search DB suite passes again: its security-review case for bounded page matching stores the largest text a document can hold within the write bounds, so it still proves a page never matches both large documents.

## Why it matters

The nightly --db all on main f0d03f83 (2026-11-23) failed one suite: managed-search, subtest 'security review: a page matches a bounded amount of text, then continues' (scripts/integration/managed-search.test.mjs:668). Its create() built two ~1.2 MB descriptions in one scalar each; content.create now refuses them (StoreError invalid-content from yamlLimitError, via requireSourceSize and requireYamlBounds) because the 1 MiB lexeme bound in server/managed/safe-yaml.mjs (YAML_WRITE_LIMITS.lexeme) reached the write path after 2d282f25, the last green --db all (DG-440, DG-441, DG-443 and c138d81e). The bound is intended; the test is stale.

## Milestones

- [x] Each large document keeps ~1.2 MB of text, split over two ~600 KB scalars (its description and a node's description), with a comment saying why not one scalar; the bound is unchanged. Check: the old shape is refused and the new one accepted by requireYamlBounds; node scripts/test-managed-db.mjs --suite managed-search passes.

## Linked research

No linked research yet.
