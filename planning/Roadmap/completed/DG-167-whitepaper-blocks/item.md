---
type: "Roadmap Item"
title: "Whitepaper blocks"
description: "Documents hold the whitepaper blocks as plain body directives: callout, quote, features/feature, steps, band, lead, cta and frame=card on ::diagram and ::image, each with a grammar entry, an editor view with a form, and the same drawing in the preview, the published viewer, the paged view and the PDF."
tags: ["roadmap", "DG-167", "documents"]
timestamp: "2026-10-18T15:03:41Z"
status: "done"
depends_on: ["DG-158"]
---

# Whitepaper blocks

## Goal

Documents hold the whitepaper blocks as plain body directives: callout, quote, features/feature, steps, band, lead, cta and frame=card on ::diagram and ::image, each with a grammar entry, an editor view with a form, and the same drawing in the preview, the published viewer, the paged view and the PDF.

## Why it matters

The organization whitepaper sample is built from these blocks; they hold only text and a few attributes, so they stay plain directives rather than DG-165 block assets (RS-14 gap 2.2). Sibling of DG-162; depends on DG-158.

## Order and dependencies

Delivery order 2 of 4 in the whitepaper track (RS-14 §3); runs in parallel with DG-166. Sibling of DG-162. Depends on DG-158.

## Milestones

- [x] Grammar: the eight blocks in the body grammar with validated attributes, round-trip safe
- [x] Editor views with forms, insertable from the toolbar
- [x] Parity in preview, viewer, paged view and PDF
- [x] Gates: unit tests, hosted walk step with a band, a quote and a feature grid

## Linked research

- [RS-14](/Research/RS-14-document-designs/topic.md)
