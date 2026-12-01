---
type: "Roadmap Item"
title: "The organization's name set at setup everywhere it is shown"
description: "Every place that shows the organization's name shows the name in effect (environment, else what the setup wizard stored, else the pack's), not the name built into the frontend: the print view, cover logos, the self-contained published viewer and the development identity banner, and the development server without a restart."
tags: ["roadmap", "DG-505"]
timestamp: "2026-12-01T09:43:02Z"
status: "planned"
mcp: "n/a: no hosted capability is added; the names are shown where they are already served"
---

# The organization's name set at setup everywhere it is shown

## Goal

Every place that shows the organization's name shows the name in effect (environment, else what the setup wizard stored, else the pack's), not the name built into the frontend: the print view, cover logos, the self-contained published viewer and the development identity banner, and the development server without a restart.

## Why it matters

DG-401 slice C2 brought the stored name to the browser through two escaped meta tags, but these four places still read the build-time name, so an organization set up through the wizard still sees the pack's name on printed pages, covers, published files and the dev banner.

## Milestones

- [ ] The print view shows the organization's name in effect
- [ ] Cover logos and their names follow the organization's name in effect
- [ ] The self-contained published viewer carries the name in effect at publication, escaped
- [ ] The development identity banner and the development server show the stored name without a restart
- [ ] A walk check shows a stored name with <, & and " reaching a page exactly; until then only the unit test proves the escaping and setupWizardWalk checks only the pack's fallback name (supervisor 2026-12-01)

## Linked research

No linked research yet.
