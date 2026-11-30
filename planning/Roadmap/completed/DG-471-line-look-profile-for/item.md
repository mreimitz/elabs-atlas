---
type: "Roadmap Item"
title: "Line look profile for object figures"
description: "An author builds a still object figure in a fine line look: every face filled with the ground, one 1 px outline, a 0.5 px crease ring, four line tones, one hero part drawn as an accent line by default, fitted to a 5:4 plate. It is a valid illustration asset everywhere Atlas shows one, and no existing asset changes."
tags: ["roadmap", "DG-471"]
timestamp: "2026-11-30T02:44:49Z"
status: "done"
depends_on: ["DG-470"]
mcp: "in-item"
release: "unscheduled"
---

# Line look profile for object figures

## Goal

An author builds a still object figure in a fine line look: every face filled with the ground, one 1 px outline, a 0.5 px crease ring, four line tones, one hero part drawn as an accent line by default, fitted to a 5:4 plate. It is a valid illustration asset everywhere Atlas shows one, and no existing asset changes.

## Why it matters

Owner decisions of 2026-11-29 (RS-15): the line look is the target for object figures, the crease returns, the thin line is 0.5 px and the hero is an accent line by default. This still is also what every live style falls back to, so it comes before the live figure.

## Milestones

- [x] Three line tokens `ink-edge`, `ink-mid` and a flat-mark tone for line figures (owner decision 2026-11-29, below) with theme roles, in every closed token list at once (files: the list in the RS-15 line look profile, rule 3; check: contract tests; an asset naming only the seven old tokens is valid and unchanged; contrast of each line role measured on rendered pixels per registered theme, inside the targets)
- [x] A fourth stroke weight, 0.5 px, scoped to the line profile (files: `src/illustration/kit/tokens.mjs`, `primitives.mjs`, `icon-core.mjs`, `src/illustration/authoring/audit-v1.mjs`, `.claude/skills/atlas-illustration/kit/audit.mjs`; check: the shaded profiles still refuse 0.5; the spike run with THIN=0.5 has zero findings under the line profile)
- [x] Crease option on a solid, computed by the kit and painted with the solid in its depth order; none on repeated or thin solids (files: `src/illustration/kit/solid.mjs`, `primitives.mjs`; check: unit tests for the inset bound, the dense rule and the thin rule)
- [x] The profile: ground-filled faces and a 1 px outline by default, a 5:4 plate fit over every declared pose, the three hero drawings (accent line by default; dark line and solid accent part selectable), and its audit rules (files: `src/illustration/authoring/profiles-v1.mjs`, `contract.mjs`, `audit-v1.mjs`, `src/illustration/kit/scene.mjs`, the kit audit; check: unit tests per rule, including one hero only and no text in the figure)
- [x] Three fixtures under the profile (the spike subject, a container with a lid, an instrument with a pointer), each 8 to 12 solids with a named hero, built twice byte-identically with zero findings; a contact sheet in both themes at plate widths of 320 and 960 px with 4 times crops of every junction
- [x] Hosted and MCP, solo and last: the profile is advertised by `authoring_capabilities` and accepted by the build tools; contract version, documented row in `docs/managed-mcp.md`, kind guide and `docs/illustration-standard.md` updated
- [x] Browser proof in hosted mode: the three fixture files in the canvas, embedded in a document, in the print capture and in the published viewer; existing fixtures unchanged in their own profiles

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestones 1 and 2 each change a closed list in several files at once: run each as one deliverable, not split by file, and not side by side (they share `tokens.mjs` and the audits).
- Milestone 3 is disjoint from 1 and 2 and may run beside them.
- Milestone 4 needs 1, 2 and 3. Milestone 5 needs 4.
- Milestone 6 touches shared seams (`docs/managed-mcp.md`, the MCP tools, the kind guide): solo and last before the proof.
- Milestone 7 is the one browser proof.

## Inputs

- [Line look profile](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-line-look-profile.md): every rule, the file lists for the tokens and the stroke weight, and the acceptance evidence.
- [Hero options](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-hero-options.png) and [thin weight comparison](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-thin-weight-compare.png): what the owner decided on.
- The identifiers `atlas-line/1`, `ink-edge` and `ink-mid` in the research are working names; confirm or rename them in milestone 1 and use one name everywhere.

## Decisions already taken (owner, 2026-11-29)

The crease returns for line figures. The thin line is 0.5 px. The hero is an accent line by default; the dark line and the solid accent part are selectable. Do not re-ask these.

Owner decision 2026-11-29 (milestone 1 stop): line figures take their flat marks from their own new tone, set per theme to meet the 2 to 2.5 target; the existing `ink-faint` keeps its values, so existing pictures do not change. Rule 3's targets are the pass condition, not its suggested sources: `ink-edge` and `ink-mid` take the theme colours that meet them (measured: `--muted-foreground` and `--border-strong`).

Owner decision 2026-11-29 (milestone 4b stop): the solid accent part's side tone is computed from each theme's own accent, one fixed step darker, so every theme, including saved ones, gets a matching side without any theme edit. It is not an authored theme role.

Owner decisions 2026-11-29 (milestone 5 stop): the 0.5 px lines keep their width and tones; on an ordinary-resolution screen they read lighter than rule 3's targets, which they meet at device pixel ratio 2, and this is recorded as a known limit, not a defect. In print without the whitepaper design, a line figure prints its accent in a darker shade of the theme's accent of its own, in that print mode only, so its hero line meets 4.5 against the paper; every existing picture keeps its print colours.

## Boundaries

- A saved asset under an existing profile is byte-identical before and after. The shaded profiles still refuse 0.5 px and still have no crease.
- Theme roles land in step with [DG-324](../../DG-324-diagrams-illustrations-read-theme/item.md), which owns how illustrations read their theme; if it has changed the role mechanism, follow it.
- No validator or audit rule is loosened for an existing profile; no byte or element cap is raised.

## Stop conditions

Stop and ask if a registered theme cannot meet the contrast targets for a line role without changing a colour other illustrations use.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../../plans/2026-11-29-line-figures-plan.md).
