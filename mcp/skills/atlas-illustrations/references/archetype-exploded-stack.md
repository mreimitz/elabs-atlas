<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: exploded-stack

Builder: `explodedStack` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/exploded-stack.mjs (`.claude/skills/atlas-illustration/fixtures/exploded-stack.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

Layers of one system pulled apart so each can be named: platform tiers, a stack of services.

## When not

Peers (use a fan-out); layers with more than one thing in them (use the layered platform).

## Inputs

`title`, `layers` (2 to 6 of `{ name, note? }`, bottom first), `detail` (1 names, 2 adds the note, 3 also textures the top layer), `focus` (index, optional).

## Formulas

Isometric camera. Slabs 4 x 4 cells, gap 1 level, so slab i sits at z = 1.5 i levels. Leader i starts on slab i's right edge at (4, 0.25, 1.5 i + 0.25), runs 40 px right; text is `name`, or `name: note` at detail 2 and 3 (one line, 200 px). Parts: `pile` (group), `layer-i`, `label-i`.

## Budget

2 to 6 layers; 24 px between leaders, so a note must fit one line (about 28 characters). One emphasised layer.

## Motion

None.

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- Notes that wrap: they collide with the next leader.
- Layers in top-first order: the input is bottom first.
- Details that need more than three levels.
