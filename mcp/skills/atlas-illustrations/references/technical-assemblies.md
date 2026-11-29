<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Detailed technical assemblies

Owner direction (2026-11-01): use the analytical-engine study as the improved craft direction. An illustration is a standalone asset; stories/slides reference it. The study is a visual reference, not a new production SVG or animation contract.

## Construction before decoration

1. State the technical explanation, then choose the objects that carry it. Mark physical metaphors as such. Do not turn every logical service into fictional hardware. An object figure ([object figures](object-figures.md)) is the place for a marked metaphor.
2. Plan silhouette, thickness, orientation tones, mounting surfaces and connection endpoints. A large slab plus surface marks is not a finished assembly.
3. Use native solid geometry and computed depth order. Keep top/left/right tones distinct. Do not tint all faces uniformly on hover; prefer no hover or whole-assembly lift.
4. Use meaningful detail: mounted chips, column blocks, cooling fins, connectors, sockets, inset displays. Surface marks belong to their faces. No dangling lines, double outlines or canvas-colored fake holes.
5. Keep semantic parts separate from decorative geometry. One processor assembly is one named part; its fins are not separate focus targets. Split into several semantic parts only when they need separate explanation/behavior.
6. Use stable caller-supplied IDs. Reordering objects must not retarget their docs or story references.

## Available recipes

Import from `../kit/index.mjs` relative to a builder in the skill's fixtures directory, or resolve the kit path from the builder's actual location. Do not overwrite the existing fixtures to try these recipes.

| Recipe                          | World-pixel bounds | Construction                                                                     |
| ------------------------------- | ------------------ | -------------------------------------------------------------------------------- |
| `computeModule(cam, options)`   | 112 × 64 × 28      | Carrier, package, seated heat sink, nine fins and sixteen contacts.              |
| `columnCartridge(cam, options)` | 40 × 144 × 12      | Carrier, mounted strip, seven column blocks and six edge contacts.               |
| `portBank(cam, options)`        | 128 × 32 × 16      | Four sockets with modeled walls and contact beds; openings expose real geometry. |

All return a standard native part. `options` accepts `id`, `at`, `radius`, `emphasis`, `hover`, and existing `motion` values. `at` uses the native isometric half-cell/half-level grid. Geometry dimensions above are fixed world pixels, independent of camera cell scale; positioning still uses camera cells. These are bounded recipe v1 forms, not arbitrary resizable solids. `radius` is a finite nonnegative world-pixel value (default 4); it controls body rounding and clamps at half the body dimensions. Fine fins/contacts use purpose-specific small or square corners.

```js
import { iso, computeModule, render } from "../kit/index.mjs";
const camera = iso();
const processor = computeModule(camera, {
  id: "aggregation-processor",
  at: [0, 0, 0],
  radius: 4,
});
const result = render([processor], {
  camera,
  title: "Aggregation processor",
  family: "technical-assembly",
});
// Audit result.svg with result.meta before publishing or importing.
```

The recipes reuse native box solids, orientation shading and sorting, and emit the same permitted palette and SVG attributes. They do not add a runtime, commands, schema or asset kind. Their bounds include all geometry. Port visuals are not yet a typed connection-anchor API; declare and verify endpoints in the source construction plan rather than inventing an anchor method.

## Themes and motion: do not overclaim

Owner direction is gray hairlines, primary chart colors one/two for selective emphasis, and theme-based rounding. The existing seven-token native palette is not yet a live mapping to brand-ui chart-1/chart-2. Do not inject unsupported variables into published SVGs or replace global palette values. Pass a resolved radius from the chosen theme at generation time; the new recipes do not react to later theme-radius changes. Record these gaps when delivering native assets. The standalone HTML study's embedded themes do not prove native theme parity.

Use the existing `draw`, `flow`, `pulse` modes where appropriate and the current motion contract limits. Reveal/step sidecar metadata is not evidence that sequence playback is implemented. Do not embed the study's custom controller inside an Atlas SVG. For proposed query playback, one deterministic model must drive both visible phase and values; specify pause, resume, step, reset, hidden/disposed state and reduced-motion outcomes before extending the runtime.

## Review gate

- Run the full native SVG/sidecar audit, with server validation enabled.
- Inspect normal-size and 4x junction crops in both themes. Check every mount, contact, corner, overlap and exposed face. Inspect intermediate poses when anything moves.
- Verify keyboard/touch, 390px inspection, static fallback, reset, reduced motion and duplicate-instance isolation in the actual target runtime. A successful audit is not visual proof.
- Preserve meaningful content. If a recipe or archetype exceeds element/byte budgets, simplify decorative detail first or use an explicit second view; never silently omit an essential relationship or weaken validation.
- Record source/version and evidence scope: generated, audited, browser, hosted, exported. Unverified visual quality remains an open delivery gate.
