---
type: "Roadmap Item"
title: "Dialog footer buttons follow the controls rule"
description: "Every dialog drawn by the shared dialog shell shows Cancel, Close and its extra footer actions as gray plates instead of outline buttons, and a focused accent button shows a focus ring that stands apart from its lime fill, in Light and Dark."
tags: ["roadmap", "DG-614"]
timestamp: "2026-12-19T14:59:36Z"
status: "done"
mcp: "n/a: changes how dialog buttons look; adds no hosted capability"
---

# Dialog footer buttons follow the controls rule

## Goal

Every dialog drawn by the shared dialog shell shows Cancel, Close and its extra footer actions as gray plates instead of outline buttons, and a focused accent button shows a focus ring that stands apart from its lime fill, in Light and Dark.

## Why it matters

The controls rule allows three button kinds (accent, gray plate, bare icon) and no outline buttons, yet the shared dialog shell draws every Cancel and Close as an outline button, so every dialog breaks the rule at once. The craft review of the whiteboard merge (DG-543) found it, together with a lime focus ring that sits against the lime accent fill and is hard to tell from it.

## Milestones

- [x] The shell's secondary (Cancel), read-only Close and extra footer actions use the gray plate; the held-primary option (DialogShellAction.variant) is renamed to "secondary" and draws the plate (lead ruling 2026-12-19, one caller); the shell's unit tests assert the variants
- [x] A focused accent button shows an indicator distinguishable from its fill in Light and Dark, contrast measured and recorded: the brand-ui focus ring is kept unchanged (the olive contour carries Light, the lime ring carries Dark), with a theme hand-off note, never hand-stacked ring classes
- [x] Callers that draw their own outline footer buttons inside a shell dialog are found by search and moved to the gray plate, or each kept one is recorded with its reason
- [x] node scripts/audit-ui.mjs passes, and a walk step on one shell dialog proves the plate variant and the focused primary's ring with Light and Dark captures

## Plan (to the lead before code)

- **Where:** `src/shell/dialog-shell.tsx` draws every footer: the read-only Close, the secondary (Cancel unless named) and `ActionButton` (extra `actions`) all pass `variant="outline"`. They become `variant="secondary"`, brand-ui's gray plate (`inset-ring` with a transparent `--secondary-border`, so no border). The sheet variant's corner Close is already a bare icon and is not touched.
- **Disabled primary:** `DialogShellAction.variant: "outline"` draws a primary that cannot be used yet as an outline. No caller in `src/` passes it today (search 2026-12-19). Proposed: remove the option, since the primary is disabled with the shared `disabled:opacity-50` rule; if the lead prefers to keep it, it draws the gray plate instead.
- **Focus ring:** brand-ui's `Button` uses `focus-ring` with `ring-offset-2` on `--background`, and the Atlas theme aliases `--ring` to the lime accent, so a focused accent button shows a lime ring around a lime fill. Two candidates, chosen by measured contrast in Light and Dark: (a) set the focus ring colour seam (`--focus-ring-color`) for the accent button only, to the theme's `--ring-contour` ink, through one scoped rule in the shell's or the app's theme layer; (b) keep the colour and rely on the 2 px background gap. The ring must stay brand-ui's `focus-ring` utility; no hand-stacked ring classes. If the fix belongs in the brand-ui theme itself, the item records the hand-off and ships (a) in the app layer only.
- **Callers:** a search for outline buttons passed into shell dialogs as `actions`, `footerStart` or body controls that act as footer buttons; each is moved or recorded with its reason. Outline badges and form-adjacent outline controls elsewhere (about 360 uses of the outline variant) are out of scope.
- **Proof:** the shell unit tests (`scripts/tests/dialog-shell*.test.mjs`) assert the three footer slots render the plate, with fail-without-fix proof; `node scripts/audit-ui.mjs`; the existing walk step `dialogShellWalk` gains a check of the footer slots' computed style (no border, plate fill) and of the focused primary's ring, with Light and Dark captures; a craft review of the captures by a reviewer who did not build it.
- **Size:** one shell file, its tests, one walk step; no server or MCP change.

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
