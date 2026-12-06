---
type: "Roadmap Item"
title: "Document Web reader: smaller text, figures on the text width, diagrams without cards"
description: "The document Web view reads at a quieter size: body text 15 px (line about 24 px), tables 14 px, captions 13 px, headings stepped down with the body, and the narrow-container and reference-archetype scales lowered to match. Every figure and embed (tables and diagrams alike) sits on the text track (632 px), aligned with the paragraph edges: a table with many columns scrolls sideways inside that width, and a diagram wider than the column is scaled down to fit, with the existing expand control (lightbox) as the way to see it large. A diagram embedded in a document draws no card by default: no grey frame, no padding box, no light ground panel behind the picture (dark canvases keep their ground); an embed with its own written frame= is unchanged. A two-column section (:::columns) also sits on the text track, its outer edges on the paragraph edges, its columns stacking only when one would fall below a readable width; headings and paragraphs inside a column use the same reader sizes as outside (an aside keeps its smaller sidebar text). Every other block that took the wide track (images, charts and data tables, steps and feature grids, metric rows, galleries, directory and route lists, story and element embeds, long bands, editorial and sub heroes) also lines up with the paragraph edges; only full-bleed fills (bands, dark quotes, cover and split main heroes) still run edge to edge, with their content on the text track. Pages view and PDF typography are unchanged."
tags: ["roadmap", "DG-568"]
timestamp: "2026-12-06T20:10:00Z"
status: "planned"
mcp: "n/a: changes the document Web view's default look only; adds no hosted capability"
---

# Document Web reader: smaller text, figures on the text width, diagrams without cards

## Goal

The document Web view reads at a quieter size: body text 15 px (line about 24 px), tables 14 px, captions 13 px, headings stepped down with the body, and the narrow-container and reference-archetype scales lowered to match. Every figure and embed (tables and diagrams alike) sits on the text track (632 px), aligned with the paragraph edges: a table with many columns scrolls sideways inside that width, and a diagram wider than the column is scaled down to fit, with the existing expand control (lightbox) as the way to see it large. A diagram embedded in a document draws no card by default: no grey frame, no padding box, no light ground panel behind the picture (dark canvases keep their ground); an embed with its own written frame= is unchanged. A two-column section (:::columns) also sits on the text track, its outer edges on the paragraph edges, its columns stacking only when one would fall below a readable width; headings and paragraphs inside a column use the same reader sizes as outside (an aside keeps its smaller sidebar text). Every other block that took the wide track (images, charts and data tables, steps and feature grids, metric rows, galleries, directory and route lists, story and element embeds, long bands, editorial and sub heroes) also lines up with the paragraph edges; only full-bleed fills (bands, dark quotes, cover and split main heroes) still run edge to edge, with their content on the text track. Pages view and PDF typography are unchanged.

## Why it matters

Owner report on the partner edition's trial (rc.4, document Web view, 2026-12-06): the text is far too large, full-width tables next to narrower text look wrong, and the embed cards are unwanted. The values are literal core styles, not theme tokens, so a pack cannot change them. Owner decision 2026-12-06: the new values become Atlas's default for everyone, superseding the 18/29 Web body size accepted on 2026-12-04.

## Milestones

- [ ] Web body 15 px with line about 24 px, tables 14 px, captions 13 px, headings stepped down; narrow-container and reference-archetype scales match; docs/document-reader.md updated; Pages view and PDF unchanged (checked by test)
- [ ] Tables and diagram embeds on the 632 px text track aligned with paragraph edges (no figure on the wide track in a document); wide tables scroll sideways inside it; wider diagrams scale down to fit and still open large in the lightbox
- [ ] Diagram embeds without their own frame= draw no card, padding box or light ground panel in documents; dark canvases keep their ground; written frame= values unchanged
- [ ] Column sections (:::columns) on the 632 px text track with outer edges on the paragraph edges; columns side by side on it (the stacking rule judged per column, not by the 640 px block width that would stack every one) and stacked below a readable column width; headings and paragraphs in a column at the outside reader sizes (a ### is not demoted to a smaller heading), asides keep their sidebar text
- [ ] No block in a document's Web view on the wide track: every role in `ROLE_TRACKS` that named `wide` takes the text track (wide tables and data tables scroll sideways, wide images, charts and grids scale or reflow inside it); full-track fills keep their edge-to-edge ground with content on the text track; the margin lane is unchanged
- [ ] Browser walk step covering all five in the hosted document Web view; viewer/export parity checked

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)
