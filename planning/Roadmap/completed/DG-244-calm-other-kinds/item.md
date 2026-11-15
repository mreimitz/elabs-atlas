---
type: "Roadmap Item"
title: "Calm organization look for the other diagram kinds"
description: "Sequence, process, tree, erd and marketecture drawings use the organization neutrals with green as the one accent and fewer line styles, matching the calm architecture flow lines, checked in light and dark with before and after captures of every kind."
tags: ["roadmap", "DG-244"]
timestamp: "2026-10-26T13:26:49Z"
status: "done"
---

# Calm organization look for the other diagram kinds

## Goal

Sequence, process, tree, erd and marketecture drawings use the organization neutrals with green as the one accent and fewer line styles, matching the calm architecture flow lines, checked in light and dark with before and after captures of every kind.

## Why it matters

Owner decision 2026-10-25: the other kinds use a lot of blue, extra colours and line styles that do not fit the organization theme.

## Milestones

- [x] Colour and line-style audit per kind with before captures
- [x] Blue and extra colours replaced by neutrals plus the green accent; line styles reduced
- [x] After captures in light and dark for the owner; viewer and export parity

## Linked research

No linked research yet.

## Acceptance criteria

- No sequence, process, tree, erd or marketecture drawing paints a blue or other hue token (`--info`, `--link`, `--chart-*`, `--flow-edge-strong` where it is blue) for lines, lanes or fills, except where colour is the authored subject (a user-set `color:` or a chart); green (`--primary`) is the only default accent (static test over the kind renderers).
- Each kind keeps at most two line styles by default (solid plus one of dashed or dotted), and every meaning a dropped colour carried is still carried by a head, dash, label or glyph (WCAG 1.4.1).
- Before and after captures of each kind's example in light and dark are produced for the owner; viewer and export parity per kind.
