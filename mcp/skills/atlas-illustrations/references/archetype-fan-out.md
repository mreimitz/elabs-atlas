<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: fan-out

Builder: `fanOut` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/fan-out.mjs (`.claude/skills/atlas-illustration/fixtures/fan-out.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

One source that feeds, calls or publishes to several peers: a gateway and its services, an event and its subscribers.

## When not

A hierarchy deeper than one level (use a tree); a many-to-many mesh; fewer than 2 or more than 6 targets.

## Inputs

`title` (accessible name), `source` (text), `targets` (2 to 6 texts, top to bottom), `focus` (index of the one emphasised target, optional), `motion` (`none` or `reveal`).

## Formulas

Cards are 128 x 48 px. Pitch between target rows: 72 px. Target column at x = 256. Source y = snap((n - 1) x 72 / 2) to the 8 px grid, x = 0. Each connector runs from the source's right edge (128, source y + 24) through an elbow at x = 192 to the target's left edge (256, target y + 24), arrow at the end. Parts: `source`, `target-i`, `flow-i`.

## Budget

At most 6 targets (fold the rest into one target named `+ N more`). One emphasised target. Labels at most 16 characters.

## Motion

`reveal` marks each connector `draw` and records one connector per step (at most 6 steps).

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- More than one accent: the eye has nothing to land on.
- Targets with different heights or an off-grid column: the connectors stop meeting the cards.
- A label that names the arrows: put the verb in the source or target text.
