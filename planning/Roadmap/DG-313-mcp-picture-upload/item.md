---
type: "Roadmap Item"
title: "MCP picture upload"
description: "An external AI client connected through the hosted MCP endpoint can add a new picture to Atlas, either by sending the picture bytes (base64) or by giving a public https address that Atlas downloads, and then use it in a Markdown document, a product (icon, illustration, gallery), a project (picture, gallery) or a presentation, acting as the person who owns the API key."
tags: ["roadmap", "DG-313"]
timestamp: "2026-11-11T08:56:59Z"
status: "active"
mcp: "in-item"
---

# MCP picture upload

## Goal

An external AI client connected through the hosted MCP endpoint can add a new picture to Atlas, either by sending the picture bytes (base64) or by giving a public https address that Atlas downloads, and then use it in a Markdown document, a product (icon, illustration, gallery), a project (picture, gallery) or a presentation, acting as the person who owns the API key.

## Why it matters

Today MCP tools can only reference Image assets someone already uploaded in the web app (DG-145 left image creation to Atlas; RS-13 put MCP tools for Media out of scope). An AI client that drafts a document, product page or presentation therefore stops at the picture and the person must finish by hand. Owner asked for both the bytes and the web-address route on 2026-11-04.

## Milestones

- [ ] Contract: one write tool that creates an Image asset (title, alt, optional caption and credit, idempotency key) either in a folder the person may create in or in a Markdown document's Media, from exactly one of data (base64) or url; returns the document id, ws/<id> and the ready Markdown image; same type and size rules as the web upload (PNG, JPEG, WebP, SVG; SVG never placed into HTML); docs/managed-mcp.md; server instructions text not lengthened. Check: contract and MCP tests for both sources, every refusal, and the instructions length.
- [ ] Bytes route: base64 data decoded and validated by the existing upload validator under a per-tool request body cap sized for MCP clients; a declared type that does not match the bytes, an oversized body and a folder or document the person may not write are refused and write nothing. Check: MCP tests with fail-without-fix proof for each refusal.
- [ ] Web address route: Atlas fetches https only, with no cookies or credentials, refuses loopback, private, link-local and cloud metadata addresses after DNS resolution and on every redirect (bounded redirects), caps size and time, and validates the bytes as an upload. Security review. Check: tests against a local fixture server for redirects to private addresses, DNS rebinding, oversize, slow and wrong-type responses.
- [ ] Use everywhere: tool descriptions and the product, project and document guides say how a new picture becomes a product icon, illustration or gallery item, a project picture or gallery item, a picture in a Markdown document and a picture in a presentation; the folder-placement rules of product_set_default, product_gallery_set and project_set are unchanged. Check: an MCP test that uploads a picture and sets it in a product gallery and a document, and a hosted walk step for the document case.

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
- [RS-13](/Research/RS-13-document-media-folder/topic.md)
