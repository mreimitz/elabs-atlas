<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: hub-and-spokes

Builder: `hubAndSpokes` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/hub-and-spokes.mjs (`.claude/skills/atlas-illustration/fixtures/hub-and-spokes.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

One thing everything else connects to: a platform and the services around it.

## When not

A sequence (use a cycle ring or a fan-out); more than 8 spokes; spokes that talk to each other.

## Inputs

`title`, `hub` (text), `spokes` (3 to 8 texts, clockwise from the top), `focus` (index, optional), `motion` (`none` or `reveal`).

## Formulas

Cards are 128 x 48 px. The hub card sits at (288, 280), so its centre c = (352, 304). Spoke i centre = c + (224 cos a, 144 sin a), a = -90 deg + 360 deg x i / n, then each card's corner is snapped to the 8 px grid. Each link is a straight arrow from the hub's edge to the spoke's edge along the line between the two card centres. Parts: `hub`, `spoke-i`, `link-i`.

## Budget

3 to 8 spokes; 5 reads best. One emphasised spoke at most. At 8 spokes, labels must stay under 12 characters.

## Motion

`reveal` marks each link `draw` and records two links per step (at most 4 steps).

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- Spokes drawn as a column: that is a fan-out.
- Cross-links between spokes: they turn the figure into a mesh.
- A hub label longer than the card.
