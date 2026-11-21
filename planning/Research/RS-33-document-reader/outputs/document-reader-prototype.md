---
type: "Source Reference"
title: "Interactive document reader prototype"
description: "Self-contained HTML companion to the document reader concept: the article and hub archetypes, the outline rail, the lane and centred layouts, the figure system and a design-notes layer; sample content only."
tags: ["research", "RS-33"]
timestamp: "2026-11-21T11:40:00Z"
status: "captured"
---

# Interactive document reader prototype

Open [the interactive HTML](./document-reader-prototype.html). One file, no build step. It loads
Source Sans 3 from Google Fonts and falls back to the system face offline. All content is sample
text written for the prototype. It does not connect to Atlas and writes nothing.

The [concept paper](./2026-11-21-document-reader-concept.md) is authoritative where the prototype
simplifies behaviour.

## Review paths

1. Article, Lane: scroll from the masthead to the end. Watch the rail (current chapter opens,
   progress line, changed dots), the footnote beside its sentence, Figure 1 on the wide track and
   Figure 2 in the lane beside the list it explains.
2. Layout switch to Centred: the same page with centred text and symmetric breakouts (option B).
3. Figure 1: switch Technical and Visual, then expand.
4. Archetype switch to Hub: routes, the directory rows on one column template, the tall process
   diagram in the lane.
5. Design notes: seven numbered notes name each decision and the measured defect it replaces.
6. Narrow the window below 1040 px: the rail becomes a Contents control; below 960 px of document
   area the lane folds inline.

## Deliberate limits

- The lens switch restyles the drawing; it does not load a second lens.
- The reference archetype is specified in the concept paper and not drawn.
- "Changed since your last visit", reading time and versions are static sample values.
- Checked in a headless Chromium at 1440 by 900 (light, dark), 1100 px and 390 px: no console
  errors, no horizontal page scroll, body text at 608 px and 64 characters per line on average.
