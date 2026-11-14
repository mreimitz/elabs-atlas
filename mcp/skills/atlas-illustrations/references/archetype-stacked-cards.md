<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Archetype: stacked-cards

Builder: `stackedCards` in kit/archetypes.mjs (`.claude/skills/atlas-illustration/kit/archetypes.mjs`). Fixture: fixtures/stacked-cards.mjs (`.claude/skills/atlas-illustration/fixtures/stacked-cards.mjs`) (its `INPUTS`), built and audited by `fixtures/build-all.mjs`.

## Best for

Versions or stages of the same artefact, newest in front: draft, review, publication.

## When not

Layers of a system (use the layered platform or the exploded stack); more than 5 cards.

## Inputs

`title`, `cards` (2 to 5 texts, back to front).

## Formulas

Cards 192 x 56 px; card i at (32 i, 72 i), so each card is 16 px below the previous and 32 px to the right; the front (last) card is the one emphasis. Parts: `card-i`.

## Budget

2 to 5 cards; titles at most 20 characters. No motion (the figure is static by design).

## Motion

None.

## Reproducibility checklist

- [ ] Every input is in the fixture's `INPUTS`; nothing else (no date, random value or environment) reaches the geometry.
- [ ] Two builds from the same inputs give byte-identical SVG and sidecar (`scripts/tests/illustration-archetypes.test.mjs`).
- [ ] `node .claude/skills/atlas-illustration/fixtures/build-all.mjs` reports 0 findings for the fixture.
- [ ] The capture is reviewed in light and dark, desktop and phone.
- [ ] Motion, if any, follows the motion contract (`docs/illustration-standard.md#motion-contract-dg-237`): the static frame is complete.

## Anti-patterns

- Overlapping cards: the audit refuses parts that overlap; keep the 16 px gap.
- Emphasis on a back card.
- Detail text inside the cards: the title is the content.
