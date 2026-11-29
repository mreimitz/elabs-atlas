---
type: "Roadmap Item"
title: "Illustration kit: camera as a parameter and exact curves"
description: "The illustration kit projects solids for any azimuth and elevation, offers the 2:1 view beside the 30 degree isometric view, and can write circles and rounded corners as exact arcs. Every existing fixture and saved asset keeps its bytes."
tags: ["roadmap", "DG-470"]
timestamp: "2026-11-29T18:13:46Z"
status: "done"
depends_on: []
mcp: "n/a: kit geometry and serialisation only; no hosted capability is added or changed"
release: "unscheduled"
---

# Illustration kit: camera as a parameter and exact curves

## Goal

The illustration kit projects solids for any azimuth and elevation, offers the 2:1 view beside the 30 degree isometric view, and can write circles and rounded corners as exact arcs. Every existing fixture and saved asset keeps its bytes.

## Why it matters

Owner direction of 2026-11-29 (RS-15): object figures in a fine line look, still and live. The fixed view vector and the polyline curves are the two geometry limits the line look spike found in the kit, and every later item of the track builds on their removal.

## Milestones

- [x] Camera parameters: the view direction is a property of the camera (azimuth, elevation), not a constant in the solid module; `iso()` is a fixed case of it (files: `src/illustration/kit/camera.mjs`, `camera.d.mts`, `solid.mjs`, `scene.mjs`; check: every fixture rebuilt by `.claude/skills/atlas-illustration/fixtures/build-all.mjs` is byte-identical, kit and archetype tests pass)
- [x] 2:1 camera: a kit camera with azimuth 45 degrees and sine of the elevation 0.5, with face visibility and depth order correct for it (check: unit tests for the projected ground axes at 26.57 degrees and for a box, a cylinder and a pipe; the RS-15 line look spike subject drawn with it has zero audit findings)
- [x] Exact arcs as a serialiser option: circular footprints, rounded corners and circular face details are written as arc commands when the option is on; it is off by default, so every existing profile keeps its bytes (files: `src/illustration/kit/solid.mjs`, `scene.mjs`, kit tests; check: fixtures byte-identical with the option off; with it on the spike subject shows no facet at 4 times, its byte count is recorded and smaller, and the SVG contract accepts the file or the refused construct is named)

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestone 1 first: it changes the modules the other two build on.
- Milestones 2 and 3 touch different parts of the kit and may run side by side after 1, but both add tests to the kit test file; give each its own test file to keep them disjoint.
- There is no browser proof milestone: nothing a user sees changes. The byte-identity check of the fixtures is the proof.

## Inputs

- [Line look profile](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-line-look-profile.md), rules 5 and 7, and its findings table.
- [Line look spike](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-line-look-spike.mjs): the subject to draw and the facets to remove.

## Boundaries

- No existing fixture, catalog primitive or saved asset changes a byte. The arc option stays off for every existing profile; the research proposal's unscoped wording is narrowed here on purpose.
- No new token, weight, profile or contract text: those belong to [DG-471](../../DG-471-line-look-profile-for/item.md).
- The toolkit version and its reproducible old builds are untouched.

## Stop conditions

Stop and report if making the view a camera property cannot keep a fixture byte-identical, or if the SVG contract refuses arc commands: name the refused construct and leave the option unshipped.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../../plans/2026-11-29-line-figures-plan.md).
