---
type: "Research Output"
title: "Line look: a proposed profile for the existing SVG kit"
description: "Specification proposal for a versioned line-look profile on the current illustration kit and standard: ground-filled faces, one line width, four line tones, a crease ring, a 2:1 camera, a fitted 5:4 plate and exact curves; the spike that drew it with the unchanged kit, the files each change touches, the audit rules and the acceptance evidence."
tags: ["research", "RS-15", "output"]
timestamp: "2026-11-29T23:06:25Z"
status: "review"
---

# Line look: a proposed profile for the existing kit

Status: a proposal. Nothing here is implemented except the spike. The current standard, tokens, validator and every saved asset are unchanged. Names such as `atlas-line/1`, `ink-edge` and `ink-mid` are working names for this document, not shipped identifiers.

## Purpose

The still half of the owner's direction of 2026-11-29: an object figure that reads as fine line art, produced by the same kit, carried by the same SVG contract, and therefore usable at once in documents, slides, print, exports and the published viewer. The live figure ([engine concept](2026-11-29-live-figure-engine-concept.md)) renders this same look; the still it falls back to is exactly this output.

## What the spike shows

[The spike](2026-11-29-line-look-spike.mjs) draws one object (a compute block, a three-disc store with a lid, a pipe, a base plate) using only public kit calls: `boxSolid` and `cylinderSolid` with `faces` set to `paper` on all three sides, an outline weight of 1, `ink-faint` outlines and an `ink` hero, and a crease ring as a face detail at 0.75 px. Result: 30 paths, 5 named parts, **zero audit findings**, strokes at two weights only (12 at 1, 18 at 0.75). See [the result](2026-11-29-line-look-spike.svg) and [the capture in both themes](2026-11-29-line-look-spike.png).

So the look is mostly a matter of defaults. The spike also shows what the kit cannot yet do:

| Seen in the spike | Cause | Fix proposed below |
| --- | --- | --- |
| Crease rings and rounded corners show facets at 2 times | Curves are polylines: 24 segments for a detail circle, 4 per detail corner, 6 per box corner | Exact arcs (rule 7) |
| Only two line tones, so silhouettes and creases cannot be told apart by tone | The closed token list has `ink` and `ink-faint` only | Two more tokens (rule 3) |
| The crease is a face detail, painted after its own solid, and a builder has to compute it by hand | No crease option on a solid | A solid option (rule 4) |
| The object fills its viewBox edge to edge | `render` fits the content bounds plus 16 px | A plate fit (rule 6) |
| The view is steeper than the reference | Only the 30 degree isometric camera exists | A second camera (rule 5) |
| 50 KB for 30 paths | Polyline curves | Exact arcs (rule 7) |

## The profile

`atlas-line/1`, chosen per asset like the existing `atlas-legacy/1` and `atlas-brand/1`. A build under this profile differs from today's in the following and in nothing else.

### 1. Faces

Every visible face of every solid is filled `paper`. `wash` and `shade` are not used. Face seams keep the existing rule (each face stroked in its own fill at 0.75 px), so strips of a curved side still merge.

Dark theme: `paper` is the page colour there too, so the figure sits on its surface without a plate rectangle. The figure draws no background of its own.

### 2. Line width

Exactly one outline weight: **1 px**, non-scaling, round joins and caps, for every silhouette and every edge between smooth groups. No part is made important by a heavier line.

The one thinner weight is for the crease and for flat marks lying on a face. **Decided by the owner on 2026-11-29: 0.5 px**, as in the reference ([both weights side by side](2026-11-29-thin-weight-compare.png)).

That makes four stroke weights in the standard (0.5, 0.75, 1 and 1.5). The kit already draws 0.5 when asked; what refuses it today is one rule. Run with `THIN=0.5`, the spike [draws](2026-11-29-line-look-spike-0.5.svg) and the audit reports six findings, all `stroke-weight`, one per crease. The places that hold the list of weights and must change together:

- [kit tokens](../../../../src/illustration/kit/tokens.mjs) (`STROKE`, `STROKE_WEIGHTS`)
- [kit primitives](../../../../src/illustration/kit/primitives.mjs) and [the icon core](../../../../src/illustration/kit/icon-core.mjs), which both refuse a weight outside the list
- [the authoring audit](../../../../src/illustration/authoring/audit-v1.mjs) and [the kit audit](../../../../.claude/skills/atlas-illustration/kit/audit.mjs), whose message names the three weights
- [the standard](../../../../docs/illustration-standard.md) ("exactly three stroke weights") and the skill reference that repeats it

Scope the new weight to the line profile: an asset under the shaded profiles is still refused 0.5, so their look cannot drift.

The seams between a solid's own faces keep their 0.75 px stroke in the face's fill colour. They are invisible by design and are not the thin line.

### 3. Tones

Four line tones and the ground, by role:

| Role | Token | Use | Target contrast on the ground |
| --- | --- | --- | --- |
| Ground | `paper` (exists) | Every face | n/a |
| Strongest line | `ink` (exists) | The hero when the dark-line drawing is chosen | 9 or more |
| Silhouette | `ink-edge` (new) | Outlines of every other solid | 5 to 8 |
| Inner line | `ink-mid` (new) | Creases, edges inside a part | 3 to 4.5 |
| Flat mark | `ink-faint` (exists) | Marks on a face, background parts, dashed guides | 2 to 2.5 |
| Accent | `accent` (exists) | The hero's outline by default (rule 9); its fill when the solid drawing is chosen | 4.5 or more as a line |

Today's defaults give `ink` 9.2 and `ink-faint` 2.6 on light paper, and 15.3 and 7.1 on dark. The dark `ink-faint` is far too strong for a flat mark (7.1 against a target near 2.4), so the dark roles need their own values, not a copy of today's.

Theme sources, following the role proposal of 2026-11-01: `ink-edge` from the theme's strong border, `ink-mid` from its border, `ink-faint` from a muted step, `ink` from the foreground. Contrast is **measured on rendered pixels per theme** before a theme is approved for the profile; the table's targets are the pass condition, not the hex values.

Adding two tokens touches a closed list in each of these, and they must change in one item:

- [the SVG contract](../../../../server/managed/svg-contract.mjs) (`ILLUSTRATION_TOKENS`) and [its authoring copy](../../../../src/illustration/authoring/svg-contract-v1.mjs)
- [kit tokens](../../../../src/illustration/kit/tokens.mjs) (`TOKENS`), [kit solids](../../../../src/illustration/kit/solid.mjs) (`DETAIL_TOKENS`), [kit primitives](../../../../src/illustration/kit/primitives.mjs), [the file palette](../../../../src/illustration/kit/file-palette.mjs)
- [build profiles](../../../../src/illustration/authoring/profiles-v1.mjs) and [the drawing palette](../../../../src/themes/drawing-palette.mjs) (both match the token names with a fixed pattern)
- [the inline sanitiser](../../../../src/illustration/inline/sanitise.ts) (`ILLUSTRATION_TOKEN_NAMES`), [screen tokens](../../../../src/illustration/inline/tokens.ts) and [print tokens](../../../../src/illustration/inline/print-tokens.ts)
- [the theme schema](../../../../schema/theme.v1.json) and the pack's theme files ([content theme](../../../../pack/neutral/theme/content-theme.json), [extension defaults](../../../../pack/neutral/theme/extension-defaults.json), [themes](../../../../pack/neutral/theme/themes.css))
- [the design theme preview](../../../../src/design/theme-preview.tsx), the MCP [kind guide](../../../../server/managed/mcp/kind-guide.mjs) and [skill sources](../../../../server/managed/mcp/skill-sources.mjs)

A saved asset that names only the seven old tokens stays valid and unchanged. An asset under the new profile that is opened by an older reader falls back to its hex values, as today.

### 4. Crease

A solid may carry one crease ring: its top outline inset by a distance, drawn at the thin weight (0.5 px) in `ink-mid`.

- Option on the solid (`crease: <inset in world pixels>`), so the kit computes the ring and paints it with the solid, in the solid's depth order.
- Inset: 1 to 2.5 % of the object's width, and under half the solid's shorter side. The spike uses 2.2 and 1.4 model units on a 156-unit object.
- **Dense rule:** repeated parts (keys, slats, fins) carry no crease; their top outline is enough.
- A thin solid (under 4 px of side at the drawn scale) carries none.

**Decided by the owner on 2026-11-29: the crease returns under this profile.** That reverses the fourth-review decision of 2026-10-18, which dropped it as a double line, for line figures only; the shaded profiles keep that decision. The contact sheet at two sizes and in both themes stays in the acceptance evidence. A crease that reads as a double line there is a defect to fix (inset, tone, the dense rule), not a reason to drop it without asking.

### 5. Camera

A second camera beside `flat()` and `iso()`: orthographic, azimuth 45 degrees, sine of the elevation 0.5. Screen `x = (x - y) * cos 45`, screen `y = (x + y) * sin 45 * 0.5 - z * cos 30`. Ground axes fall at 26.57 degrees.

The fixed view vector in the solid module (`VIEW`, `facesViewer`, `orientation`) becomes a property of the camera. It is done once, here, with azimuth and elevation as parameters and the two existing cameras as fixed cases of it, so the kit can also draw the named preview frames and match the live engine's rest view. Existing fixtures must rebuild byte-identically.

### 6. Plate

Under the profile, `render` fits the figure to a **5:4 plate**: the viewBox has that ratio, the object is centred, and its bounds take 70 % of the plate's width by default (60 to 75 % allowed). The fit uses the object's most extreme pose when the model declares states, so nothing leaves the plate when it moves.

No floor grid, no stage float, no plinth by default. A floor grid stays available as the one decorative layer.

### 7. Curves

A circle or a rounded corner under an orthographic camera is an ellipse arc. The kit emits SVG arc commands for circular footprints, rounded corners and circular details, in place of polylines. Silhouette verticals of a curved side attach at the arc's tangent points.

Effect: curves are exact at every size, and files shrink. The audit's element and byte caps are unchanged.

### 8. What a line figure does not contain

Under the profile the audit refuses: a `label` or `leader` part, text inside a part, a face detail of kind `text`, `bars`, `spark`, `grille`, `ports` or `screen`, any `wash` or `shade` fill, any outline weight other than 1 px and any thin line other than 0.5 px, more than one hero, and more than 16 solids without an explicit `dense: true` on the build.

Names and explanations are not lost: each part keeps its title and documentation in the file's `parts` map, shown in the hover card and read by the keyboard walk. The figure itself stays wordless.

### 9. Hero

Exactly one part (or one family of identical parts) is the hero. **Decided by the owner on 2026-11-29** on [a three-way picture](2026-11-29-hero-options.png): the accent line is the default, and the other two are selectable.

| Hero drawing | Drawn as | Status |
| --- | --- | --- |
| Accent line | `accent` outline at the one line weight, ground fill | **Default** |
| Dark line | `ink` outline, ground fill | Selectable. No colour anywhere; the choice for monochrome print. |
| Solid accent part | Top `accent`, sides one step darker, no tint on the rest | Selectable. Needs a derived side tone, so one more role per theme. |

The choice is a property of how a figure is shown, not of its model: a figure is authored once and the host (or the author's default for that file) picks the hero drawing. The audit accepts all three and still refuses more than one hero.

## Kit and standard changes, in dependency order

1. Camera parameters and the view vector moved out of the solid module (rule 5). Proof: every existing fixture byte-identical.
2. Exact arcs (rule 7). Proof: existing fixtures re-captured and reviewed; byte counts recorded.
3. Crease option on a solid (rule 4).
4. Two tokens and their theme roles (rule 3), in every file listed; the fourth stroke weight for the line profile (rule 2), in every file listed there.
5. The profile: defaults, plate fit and audit rules (rules 1, 2, 6, 8, 9).
6. Standard and skill text; three fixtures (below).

Steps 1 and 2 change no contract and can land first. Step 4 holds both contract changes: two tokens and one stroke weight.

## Acceptance evidence

- Three fixtures under the profile, each one object of 8 to 12 solids with a named hero: the spike's subject, one container with a lid, one instrument with a needle or pointer. Built twice, byte-identical.
- Zero audit findings, with the profile's rules active.
- A contact sheet reviewed by the owner: both themes, at plate widths of 320 px and 960 px, plus 4 times crops of every junction. No doubled line, no facet, no line showing through a fill.
- Contrast of each line role measured on the rendered pixels of each registered theme, inside the targets of rule 3.
- The same three files opened in hosted Atlas: canvas, document embed, print capture, published viewer.
- Existing fixtures unchanged in their own profiles.

## Not in this profile

Motion, turning, the assembly intro and hero states: these belong to the live figure. Face shading, labels and technical recipes: these stay in the existing profiles.

## Measurements on three line fixtures (2026-11-29)

Three fixtures now draw under the profile, one per hero drawing: a compute block with a store (accent line hero, 12 solids), a crate (dark line hero, 10 solids) and a gauge (solid accent hero, 8 solids). A test builds each twice and checks that the builds match, that both audits return nothing, that each has 8 to 12 solids and exactly one hero, that every crease inset is at least 1.56 % of the object's width, and that the committed files equal the built ones.

### Correction to section 4

Section 4 says the spike uses insets of 2.2 and 1.4 model units on a 156-unit object. 2.2 is 1.41 %, but 1.4 is 0.90 %, below the 1 % floor this profile sets. The spike's smaller crease therefore breaks its own rule. The fixtures use at least 1.56 %, and their test enforces it.

### Contact sheet

Each fixture was captured in headless Chromium in the corporate and event themes, light and dark, at plate widths 320 and 960, with four-times crops of every junction (where two parts meet, and each crease corner).

- One defect was found and fixed: the gauge's dial was a disc one unit thick, and at 320 px its top and bottom edges drew as a doubled ring. The dial is gone; the ticks are now marks on the housing top.
- After that fix, no crop shows a doubled line, a visible facet or a line showing through a fill.
- The crease rings read as an intended inner ring at both widths, not as a double line.
- The crate's label mark is barely visible in dark at 320 px. That matches the thin-line finding below.

### Contrast per role

Method: for each role, every other line and fill is painted paper, the figure is rendered, and each pixel that differs from paper is measured against the paper colour. The table gives the peak contrast, the lowest over the fixtures that draw that role, at device pixel ratio 1 and 2; where 320 and 960 differ, both are given as a range. The median is in the JSON file. It is lower than the peak because anti-aliased edge pixels count too, so it is not the line's own contrast.

Screen colours are the page tokens of each theme and scheme. The print rows use the print tokens in the light scheme, plain and with the whitepaper variables. The print columns were measured again after the line print accent (below); only the corporate plain accent and accent-side cells changed.

| Role (target) | Corporate light | Corporate dark | Event light | Event dark | Print corporate plain | Print corporate whitepaper | Print event plain | Print event whitepaper |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ink, dark line hero (9+) | 9.08–9.22 / 9.22 | 15.04–15.31 / 15.31 | 13.50–13.69 / 13.69 | 13.64–13.89 / 13.89 | 12.92–13.10 / 13.10 | 12.92–13.10 / 13.10 | 12.92–13.10 / 13.10 | 12.92–13.10 / 13.10 |
| ink-edge (5 to 8) | 5.97 / 5.97–6.05 | 7.13 / 7.13 | 5.97 / 5.97–6.05 | 6.47 / 6.47 | 5.71 / 5.71–5.79 | 5.71 / 5.71–5.79 | 5.71 / 5.71–5.79 | 5.71 / 5.71–5.79 |
| ink-mid (3 to 4.5) | **1.67** / 3.24 | **1.75** / 3.49 | **1.67** / 3.24 | **1.71** / 3.17 | **1.65** / 3.11 | **1.65** / 3.11 | **1.65** / 3.11 | **1.65** / 3.11 |
| ink-mark (2 to 2.5) | **1.45–1.47** / 2.30–2.31 | **1.45–1.47** / 2.35 | **1.45–1.47** / 2.30–2.31 | **1.42** / 2.13 | **1.43–1.44** / 2.21 | **1.43–1.44** / 2.21 | **1.43–1.44** / 2.21 | **1.43–1.44** / 2.21 |
| accent line (4.5+) | 7.51 / 7.51 | 12.41 / 12.41 | 8.05 / 8.05 | 5.44 / 5.44 | 5.05 / 5.05 | 7.19 / 7.19 | 7.70 / 7.70 | 7.70 / 7.70 |
| accent-side (4.5+) | 9.97 / 9.97 | 7.95 / 7.95 | 10.63 / 10.57–10.72 | **3.63** / **3.63** | 7.14–7.22 / 7.14–7.25 | 9.54 / 9.54 | 10.17 / 10.12–10.25 | 10.17 / 10.12–10.25 |

Each cell is "pixel ratio 1 / pixel ratio 2". Bold marks a miss against the target in the first column.

### Findings

1. The half-pixel lines miss at pixel ratio 1 in every theme, scheme and print context. A 0.5 px line covers half a device pixel and blends into the paper, so ink-mid peaks at 1.65–1.75 against 3 to 4.5, and ink-mark at 1.42–1.47 against 2 to 2.5. At pixel ratio 2 both land in their bands (ink-mid 3.11–3.49, ink-mark 2.13–2.35). The owner decided this on 2026-11-29 (below): it is a known limit, not a defect.
2. In event dark, accent-side peaks at 3.63, below 4.5, at both widths and both ratios. The accent line in the same scheme passes at 5.44. The lead judges accent-side a fill role: the solid hero's outline is the colour of its side faces, so the 3:1 graphics threshold and the milestone 4b target of 3 apply, not the 4.5 line target. That is a lead judgement, not an owner decision. Against 3, 3.63 passes.
3. In print, the corporate theme without the whitepaper variables gave accent 1.36 and accent-side 2.12–2.14. Plain print maps accent to the page's primary colour, which in the corporate light base is a light lime. With the whitepaper variables, corporate print passes (7.19 and 9.54). The owner decided on 2026-11-29 that a line figure prints a darker accent of its own in this mode (below); with it, the corporate plain accent measures 5.05 and accent-side 7.14–7.25.
4. The dark line hero's ink in corporate light is 9.08 at 320 px and pixel ratio 1, and 9.22 elsewhere. It passes, but with no margin.
5. Ink-edge stays in its 5 to 8 band everywhere (5.71–7.13). Accent stays at 4.5 or above everywhere, the corporate plain print case included since the line print accent.

### Owner decisions 2026-11-29 (milestone 5 stop)

As written in the roadmap item: "the 0.5 px lines keep their width and tones; on an ordinary-resolution screen they read lighter than rule 3's targets, which they meet at device pixel ratio 2, and this is recorded as a known limit, not a defect. In print without the whitepaper design, a line figure prints its accent in a darker shade of the theme's accent of its own, in that print mode only, so its hero line meets 4.5 against the paper; every existing picture keeps its print colours."

- Known limit: the ink-mid and ink-mark rows at pixel ratio 1 above (finding 1) stay as measured. Nothing was changed for them.
- Line print accent: under `atlas-line/1` in the plain print design, `accent` is `color-mix(in oklab, var(--primary) 60%, black)` ([print tokens](../../../../src/illustration/inline/print-tokens.ts), `LINE_PRINT_ACCENT_MIX`). It is the same form as the side tone: it keeps the accent's hue and scales its OKLCH lightness and chroma to 60 %. The side tone follows it, because it is computed from `--accent`. In the corporate theme the primary `oklch(0.875 0.148 116.5)` becomes `#677130`: 5.06 against the paper by calculation, side tone 7.12, and 1.41 between the two.
- Why 60 %: 63 % is the weakest mix that reaches 4.5 in the corporate theme (4.53). 60 % leaves a margin (5.06) and keeps the side tone 1.41 apart from the accent, above the 1.2 floor. A stronger mix brings the two closer together.
- Scope: whitepaper print, the screen and every other profile are unchanged. A brand or profile-less asset's sanitised tree, screen maps, print maps and rendered markup were compared with the milestone 5 head in the corporate, corporate fixture and event themes, and all were identical. A theme that writes its own illustration accent keeps it in print for brand and profile-less assets and in the whitepaper design; under a line figure in the plain design it keeps it when it already meets 4.5 (see Covered). The event theme writes `#7B2D8E`, which meets it, so its print rows did not change (7.70).
- How a drawing is known to be a line figure: a line file names its profile only in its sidecar, so the inline drawing reads it from its tones. Any element painted with `ink-edge`, `ink-mid`, `ink-mark` or `accent-side` marks a line figure, since the audit refuses those tones outside `atlas-line/1`. No saved file changed: the three line fixtures keep their bytes, and their `var()` fallback for the accent stays `#4F5A00`, a dark olive, for a reader without the page variables.
- Covered (lead decision in the fix round, option 1): a theme that writes its own illustration accent. Under `atlas-line/1` in the plain (or an unknown) design, a theme's own `#hex` accent below 4.5:1 on the plain print paper (`#FFFFFF`, WCAG formula) takes the same 60 % OKLab mix toward black; one that already meets 4.5 keeps the theme's value, so its side tone stays at least 1.2 apart from it; a non-literal own accent (a `var()`, a colour function) is left as it is. With no own accent the 60 % mix of `var(--primary)` applies unconditionally. The corporate design fixture (`tests/fixtures/design/corporate.theme.yaml`, measured as `saved-own-accent`, print only) writes `#009845`: 3.77 on white (3.61 on the corporate paper), so it darkens to `#004A1E` (10.51 on white by calculation), and plain print measures accent 10.06 and accent-side 12.43 at device pixel ratio 1 and 2. The event accent `#7B2D8E` is 8.05 on white and stays (plain print 7.70 on its paper, unchanged); darkening it would have put it 1.11 from its side tone. Still not covered: in the whitepaper design, which this decision leaves unchanged, the same fixture's accent measures 3.60 and its accent-side 5.30.

Print rows measured again with `2026-11-29-line-fixtures-sheet.mjs --print-only`. That mode replaces only the print rows of the JSON file. The script now also paints every shape element (not only paths) when it isolates a role, and it refuses a paint on any other element.

# Citations

- [Direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md)
- [Gap analysis](2026-11-29-line-figure-gap-analysis.md)
- [Line look spike, source](2026-11-29-line-look-spike.mjs)
- [Line look spike, result](2026-11-29-line-look-spike.svg)
- [Line look spike, capture](2026-11-29-line-look-spike.png)
- [Look and depth rules, 2026-10-18](../notes/2026-10-18-look-and-depth-rules.md)
- [Technical illustration system concept, 2026-11-01](2026-11-01-technical-illustration-system-concept.md)
- [Illustration standard](../../../../docs/illustration-standard.md)
- [Kit camera](../../../../src/illustration/kit/camera.mjs)
- [Kit scene](../../../../src/illustration/kit/scene.mjs)
- [Kit audit](../../../../.claude/skills/atlas-illustration/kit/audit.mjs)
- [Line fixtures contact sheet, 320 px](2026-11-29-line-fixtures-320.png)
- [Line fixtures contact sheet, 960 px](2026-11-29-line-fixtures-960.png)
- [Line fixtures junction crops, compute block and store](2026-11-29-line-fixtures-junctions-line-compute-store.png)
- [Line fixtures junction crops, crate](2026-11-29-line-fixtures-junctions-line-crate.png)
- [Line fixtures junction crops, gauge](2026-11-29-line-fixtures-junctions-line-gauge.png)
- [Line fixtures contrast measurements](2026-11-29-line-fixtures-contrast.json)
- [Line fixtures capture and measurement script](2026-11-29-line-fixtures-sheet.mjs)
- [Line fixture, compute block and store](../../../../.claude/skills/atlas-illustration/fixtures/line-compute-store.mjs)
- [Line fixture, crate](../../../../.claude/skills/atlas-illustration/fixtures/line-crate.mjs)
- [Line fixture, gauge](../../../../.claude/skills/atlas-illustration/fixtures/line-gauge.mjs)
- [Line fixtures test](../../../../scripts/tests/illustration-line-fixtures.test.mjs)
