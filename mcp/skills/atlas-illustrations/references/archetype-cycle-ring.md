<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: cycle-ring

Builder: `cycleRing` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/cycle-ring.mjs (`.claude/skills/atlas-illustration/fixtures/cycle-ring.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

A loop that returns to its start: a delivery cycle, a feedback loop.

## When not

A one-way pipeline (use a fan-out or the layered platform); fewer than 3 or more than 6 stages.

## Inputs

`title`, `centre` (the loop's subject, text), `stages` (3 to 6 texts, clockwise from the top), `focus` (index, optional), `motion` (`none` or `step`).

## Formulas

Cards 128 x 48 px on an ellipse around (256, 160): stage i centre = (256 + 192 cos a, 160 + 128 sin a), a = -90 deg + 360 deg x i / n, corners snapped to the 8 px grid. Each arrow runs from card i's edge to card i + 1's edge (the last returns to the first) along the line between centres. Titles read `N  Name`. Parts: `centre`, `stage-i`, `next-i`.

## Budget

3 to 6 stages; 4 reads best. One emphasised stage. The centre label is one short phrase.

## Motion

`step` records one stage per step; a story step names the same `stage-i`.

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- Numbers that skip or repeat.
- A centre label that is a sentence.
- Using the dashed ring primitive here: its arrowheads stop short of a stage without an icon disc, and the audit refuses them as loose ends.
