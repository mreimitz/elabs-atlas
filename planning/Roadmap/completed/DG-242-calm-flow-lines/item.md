---
type: "Roadmap Item"
title: "Calm flow lines for architecture"
description: "Architecture flows draw as thin neutral gray lines with a small open circle at the source and a small arrowhead at the target; green appears only on focal elements and their flows; kinds differ by head and dash, never by colour; the blue cross-zone tone goes."
tags: ["roadmap", "DG-242"]
timestamp: "2026-10-26T13:26:47Z"
status: "done"
---

# Calm flow lines for architecture

## Goal

Architecture flows draw as thin neutral gray lines with a small open circle at the source and a small arrowhead at the target; green appears only on focal elements and their flows; kinds differ by head and dash, never by colour; the blue cross-zone tone goes.

## Why it matters

Owner decision 2026-10-25: the blue-tinted flow strokes and the blue cross-zone tone do not fit the organization theme; the reference is a wireframe user-flow figure with thin gray elbow lines.

## Milestones

- [x] Neutral gray flow tokens in both organization themes, one thin width, kind kept by head and dash
- [x] Open source dot and small arrowhead, legend and markers updated
- [x] Cross-zone blue tone removed; focal green kept; viewer and export parity, both themes

## Linked research

No linked research yet.

## Acceptance criteria

- Every architecture flow kind draws in one neutral gray stroke token (no hue: chroma under 0.01 in both organization themes) at one thin width; `data`, `request`, `access`, `control` and `network` stay distinguishable by arrowhead and dash only (unit test on the stroke and marker maps).
- Each flow draws a small open circle at its source end and a small arrowhead at its target end (none for `network`, both ends for `direction: both`); a scene test checks both ends on an orthogonal route and on a zone endpoint.
- A flow touching an `emphasis: focal` element is green (`--primary`); no flow is blue in either theme; the DG-236 cross-zone `--link` tone is removed and its tests updated with the owner decision 2026-10-25 named.
- The legend swatches match the new strokes; viewer and PNG/SVG export draw identically (parity test); a capture of the gateway example in light and dark is reviewed.

## Notes

- Supersedes DG-236's "link tone" criterion (owner decision 2026-10-25). Reference: a wireframe user-flow figure (thin gray elbow lines, open circle at the source, small arrowhead).
