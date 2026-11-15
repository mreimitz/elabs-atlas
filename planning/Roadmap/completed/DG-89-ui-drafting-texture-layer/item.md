---
type: "Roadmap Item"
title: "Drafting texture layer"
description: "Every Atlas surface carries the drafting-table texture the concept named: hairline guides that fade, fine dot fields, diagonal hatching at the edges, registration crosses at section seams, numbered section eyebrows, a drawing-style title block on the canvas, and one small the organization-green accent per hero, composed from brand-ui's shipped hairline and paper utilities at elabs-ai.com intensity, with export and viewer parity preserved."
tags: ["roadmap", "DG-89", "ui", "P1"]
timestamp: "2026-10-10T11:42:53Z"
status: "done"
depends_on: ["DG-84", "DG-85", "DG-86", "DG-87", "DG-88"]
effort: "S (half a day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Drafting texture layer

## Goal

Every Atlas surface carries the drafting-table texture the concept named: hairline guides that fade, fine dot fields, diagonal hatching at the edges, registration crosses at section seams, numbered section eyebrows, a drawing-style title block on the canvas, and one small the organization-green accent per hero, composed from brand-ui's shipped hairline and paper utilities at elabs-ai.com intensity, with export and viewer parity preserved.

## Why it matters

Slices 1 to 5 added depth through surface tiers, shadows and motion, but the owner's reference (elabs-ai.com, three drafting references) asks for the texture itself; brand-ui 6.0 ships every primitive and Atlas uses almost none. Sixth slice of the drafting-table UI concept in the finding (in the source repository).

## Boundary

Composition of brand-ui 6.0's shipped hairline and paper utilities; no new primitives, no raw colours. Owner decisions (2026-10-03): the canvas gets it too, outside the exported picture; intensity as on elabs-ai.com.

- `src/themes/org/org-light.css`, `org-dark.css`: `--hairline-stripe-ink` and `--paper-dot-ink` at 7 % (Bright) / 9 % (Dark) foreground; `--hairline-rail-width` 80rem, gutter 0.5rem, reach 7rem. `--hairline-hatch-ink` stays at the library default: SaaS zones hatch inside the picture, so changing it would change exports.
- `src/home/home-landing.tsx`, `home-hero.tsx`, `home-view.tsx`, `catalog-shelves.tsx`: the landing and the shelves stack as `hairline-rails` bands (dashed guides, a registration cross at every seam) with numbered `SectionHeader` eyebrows; the hero band carries `bg-hairline-stripes` from the top-right and `DraftingMarks` with its plate and station point in `--primary`; a `bg-dot-grid` field under the results fades downward; the empty recent box is a `hairline-slot`; collection tiles and vendor plates carry `hairline-corners`, green on hover.
- `src/panes/canvas-pane.tsx`, `src/index.css`: the lens root paints the sheet (canvas ground plus 80 px major grid lines masked to fade at the edges; the flow shell's dot grid stays as the fine pitch) and crop marks at its corners, hidden while presenting. Both live outside `.react-flow`, so exports and thumbnails never carry them.
- `src/chrome/title-block.tsx`: the title card is a drawing title block, a dashed `hairline-frame` overshooting its corners and ruled cells PROJECT (folder), SHEET (story step `n / N`, else `1 / 1`), SCALE (zoom), DATE (last save). The panel is part of the exported picture by design (D9), so the frame and cells export with it.
- `src/story/story-bar.tsx`: one hatched corner on the presenting bar. `src/shell/settings-dialog.tsx`: hatched header, a dashed rule beside the tab column, dotted theme tiles. `src/app.tsx`: the empty workspace is a dotted sheet with a dashed overshooting frame.
- Out of scope: `RevealOnEnter` on the bands (the hero already reveals once per session); `ParallaxPlane` (the results container scrolls, not the root).

## Acceptance

- Home: three `hairline-rails` bands with crosses at the seams, eyebrows `01 / Your workspace`, `02 / Recent`, `03 / Library`; the hero's `svg[data-slot="drafting-marks"]` present; no second hue on the page.
- Canvas: the lens root's paper present, the shell's own ground transparent, `canvas-sheet-marks` shown and hidden while presenting; the title block shows the four cells with live scale and the story step.
- Export parity: an SVG export before and after the slice is identical outside the title block (drawing body byte-identical with the title panel and style rules removed; the only added style rules belong to the title block's own elements); `canvas-sheet-marks` and the paper never appear in an export.
- `tests/home-tabs.mjs` passes unchanged; both themes at 1440 and 1024; `pnpm check` (strict audit included), `pnpm format:check`, `pnpm planning:check`, `pnpm lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research yet.
