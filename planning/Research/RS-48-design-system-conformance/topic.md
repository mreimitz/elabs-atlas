---
type: "Research Topic"
title: "Design-system conformance: type scale, colour roles, selection, contrast and layering"
description: "Bring every Atlas surface onto one type scale, one set of colour roles (selected, on, focus, stroke, status by role) and one layering scale that pass WCAG AA, fix them in the token layer rather than per screen, and set the canvas rule that text never renders below a minimum on-screen size."
tags: ["research", "RS-48"]
timestamp: "2026-12-19T11:07:32Z"
status: "active"
---

# Design-system conformance: type scale, colour roles, selection, contrast and layering

## Objective

Bring every Atlas surface onto one type scale, one set of colour roles (selected, on, focus, stroke, status by role) and one layering scale that pass WCAG AA, fix them in the token layer rather than per screen, and set the canvas rule that text never renders below a minimum on-screen size.

## Why now / what it feeds

The live UI audit of 2026-12-19 (docs/findings/2026-12-19-ui-audit-live.md, root causes R1 to R4, R10 and R11; findings such as U-03, U-08, U-17, U-38, U-54, U-75, U-99, U-101, U-121) found fractional font sizes from the data-density type factor in components-tokens, a light-theme muted token on the dark sidebar at 2.29:1, lime used for focus, switches and strokes at about 1.4:1, four different selected styles plus off-theme blue, the feedback button layered above every dialog, canvas text shrunk to 3 to 9 pixels, page titles in five sizes, and three typefaces where the theme names one. House rules that bind every proposal: menu and toolbar actions are icons with their label in a tooltip (text buttons only for the one primary next step, in lime); every user card, byline, owner line, comment or people list shows the person's avatar; one lime primary per surface; no status shown twice; build from brand-ui components and theme tokens; generic names only; everything a user can do stays doable over MCP.

## Scope

**In:** The type scale and weights (proposal 36, 28, 20, 16, 14, 12; no 300; no fractional sizes) and how density changes spacing instead of font size; colour roles for selected, on, focus ring, strokes and series, with a dark accent derived from the theme accent; status chips by role (state, event, warning, asset kind); the z-index scale; minimum fit zoom and on-screen text size for canvases, compare previews, flow designer and Pages; loading the theme fonts; icon-button rules (tooltip with label and shortcut, 28 or 32 pixel targets) and the avatar-on-every-user-card rule; which of these belong in @elabs-ai/components-tokens and components-ui versus Atlas.

**Out:** Implementation; a rebrand or new visual identity; dark-mode redesign beyond contrast and surface separation; organisation pack content; page-level layout changes, which RS-49 covers.

## Deliverable

A token proposal (before and after per token) with measured contrast for both themes, a checklist that a screen conforms, the split between brand-ui and Atlas changes, and draft roadmap items including any brand-ui update.

## Success criteria

Every R1 to R4, R10 and R11 finding maps to a token or rule; all proposed colour pairs pass AA in light and dark; the density factor no longer changes font sizes; the owner approves the scale from one specimen board.
