---
type: "Roadmap Item"
title: "MCP product facts and catalog tools"
description: "External AI clients can set a product's facts and its catalog entry through the hosted MCP, read several products in one call, and the product page shows fact names as readable words with web addresses as links."
tags: ["roadmap", "DG-314"]
timestamp: "2026-11-05T12:56:19Z"
status: "done"
---

# MCP product facts and catalog tools

## Goal

External AI clients can set a product's facts and its catalog entry through the hosted MCP, read several products in one call, and the product page shows fact names as readable words with web addresses as links.

## Why it matters

A product built through MCP today needs the web editor for its facts and catalog binding, so an AI client cannot finish a product page on its own.

## Milestones

- [x] product_attributes_set: full replace or merge (null removes a key), dryRun, key and value rules of the product guide, comments and key order kept, stale etag precondition-failed, bad value validation-failed with a path, idempotent for the same input
- [x] product_catalog_set: binds or clears the product's catalog entry; the entry must exist in the Public catalog (ref-missing), the lucide pack is refused
- [x] Bulk read: product_list include of attributes, gallery and defaults so one call reads several products
- [x] Product page: fact keys shown as title-cased words, https values as links, picture credit shown in the full-size viewer; screenshots reviewed
- [x] One MCP test: set facts, bind the catalog entry, upload two pictures (DG-313), set the gallery, read it back with product_get; contract version bumped and docs updated

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
- [RS-13](/Research/RS-13-document-media-folder/topic.md)
