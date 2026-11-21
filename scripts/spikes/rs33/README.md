# RS-33 spikes

- `frame-override.css`: the reading frame laid over the shipped Web view in the hosted app on
  2026-11-21. Results: `planning/Research/RS-33-document-reader/outputs/2026-11-21-live-frame-spike.md`.
- `fixtures/gen.mjs`: the reference rules of the four RS-33 contracts and the generator of
  `tests/fixtures/document-reader/*.cases.json`. Run from the repository root:
  `node scripts/spikes/rs33/fixtures/gen.mjs`.

Nothing here is imported by the app or run by a gate.
