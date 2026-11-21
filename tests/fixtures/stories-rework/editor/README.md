# Slide editor fixtures (DG-365)

The region operations the slide editor adds (`src/spec/story-ops/region-ops.ts`): `addRegion`
(type into the placeholder of a region the slide does not open yet) and `moveRegion` (the remedy
a layout change offers). Same shape as `../operations/`: one `<name>.json` and `<name>.after.md`
per case, starting from `../base.md`; `repeat` is the refusal the same operations meet on the
`after` text. Each `after` was written by running the operation and reading its diff against
`base.md`.
