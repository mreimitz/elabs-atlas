<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: layered-platform

Builder: `layeredPlatform` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/layered-platform.mjs (`.claude/skills/atlas-illustration/fixtures/layered-platform.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

A platform whose layers hold named parts: apps over data over infrastructure.

## When not

Layers with nothing in them (use the exploded stack); more than 5 layers or 4 items per layer.

## Inputs

`title`, `layers` (2 to 5 of `{ name, items }`, 1 to 4 item texts each, top first), `focus` (index, optional).

## Formulas

Flat camera. Band i is 528 x 72 px at (0, 88 i) holding its name; item k is 96 x 40 px at (112 + 104 k, 88 i + 16). Each band is a group of its base card and item cards. Parts: `band-i`, `band-i-base`, `band-i-item-k`.

## Budget

2 to 5 layers, 1 to 4 items each (20 parts at most), item text at most 12 characters. One emphasised layer.

## Motion

None.

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- Items that straddle two layers.
- A fifth item squeezed into a band: add a layer instead.
- Colour for meaning: only the accent outline marks the focus.
