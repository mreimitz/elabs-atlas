# Illustration runtime (DG-173)

An inline illustration declares motion as data; Atlas plays it (`src/illustration/runtime/`).
Nothing in the asset runs.

## Hover vocabulary

`data-hover` on a `[data-part]` group: `lift`, `tint`, `glow`, `float`, `none` (default none).

| Effect  | Drawn as                                                                                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lift`  | translate 6 px: `data-axis="z"` (default) up the screen, `x` and `y` along the isometric axes at 30 degrees; a `data-role="slab"` part also gets a hard one-step drop shadow (`--shade`, no blur) |
| `tint`  | fill `--wash`, stroke `--accent` on the part's shapes                                                                                                                                             |
| `glow`  | soft `--accent` halo (`drop-shadow` filter)                                                                                                                                                       |
| `float` | slow idle offset, always on; off under reduced motion. On a `data-role="group"` (a whole scene, DG-182) the drift is a little larger and faster                                                   |

Hovering a part plays only that part (the innermost part under the pointer, if its effect is not
`none`); the asset's empty background plays nothing, so no pointer position ever plays the whole
illustration. A part also plays while it is held by a story step (`data-held`) or marked
`data-highlight` by a slot. The decorative floor grid (`data-role="decor"`) sits outside the floating scene group, never plays and stays still. State attributes written by the runtime: `data-play`, `data-held`,
`data-key-active`. Stylesheet: `illustration-runtime.css` (all selectors under
`[data-atlas-illustration]`).

## Motion preferences and print

`prefers-reduced-motion: reduce` (or the `reducedMotion` option) removes transitions and the
float animation; effects still apply as an instant change. Print draws the rest state: no
transform, filter, tint, highlight or focus ring.

## Keyboard

An interactive asset is focusable (`tabindex=0`, `role="group"`). ArrowRight/ArrowDown step to
the next part, ArrowLeft/ArrowUp to the previous (clamped), Home and End jump, Escape clears. Decor parts are never a stop.
The active part plays its effect and its label is announced through a polite live region (or the
`announce` option): the `data-slot="label"` text, else `aria-label`, else the humanised part id.

## Story

A step target `<element>#<part>` holds the effect on that part (`handle.highlight`), see
`docs/dialect-v2.md` section 12. Unknown parts are ignored at run time.

## API

`attachIllustrationRuntime(svg, { interactive?, reducedMotion?, announce? })` returns
`{ highlight(partIds), dispose() }`; `useIllustrationRuntime(svg, options)` returns the same
handle (a no-op until `svg` is set). `IllustrationStoryContext` holds the active step's
`Map<elementId, partIds>` or null.

## Free drawings and their motion (DG-183)

A drawing inside an illustration file (a "figure") is free-drawn: it needs no part or token
marker. `sanitiseIllustration(text, { figure: true })` draws it only when the shared checker
(`server/managed/svg-contract.mjs`, `checkSvgText(text, { figure: true })`) accepts the whole
text, and then also keeps what the checker admits beyond an ordinary asset: `animate`,
`animateTransform` and `animateMotion` (an `mpath` only directly inside `animateMotion`, its
`href` a same-document fragment), their timing and value attributes (still value-checked), and
`<style>` as a parsed sheet (selectors, declarations and `@keyframes` only). A refused text
draws nothing. Without `figure`, sanitising is unchanged and drops all of these.

Scoping (`scopeIds`) prefixes ids, `begin`/`end` id references and keyframe names, sets
`data-atlas-scope` on the root, and writes the sheet back with `serializeFigureStyle`: every
rule sits under `svg[data-atlas-scope="…"]:not([data-motion-off])` inside
`@media screen and (prefers-reduced-motion: no-preference)`, so one drawing's styles never
reach another.

Declared motion (`data-motion`, up to three of `draw`, `flow`, `pulse`) is played by
`attachIllustrationMotion(svg, { reducedMotion? })` with `illustration-motion.css`: `draw`
draws the stroke on at load (a shape without one gets `pathLength="1"`; staggered by document
order), `flow` marches dashes along it (its own dash pattern, else `6 4`), `pulse` pulses its
opacity. The runtime writes `data-motion-ready` on the root and `data-motion-play` on each
element that plays. The rest state is the drawing as authored: reduced motion (the live media
query or the option) and printing (`beforeprint`/`afterprint` and the `print` query) set
`data-motion-off`, which also turns off the drawing's own sheet, and take the SMIL elements out
of the tree until motion is allowed again; `dispose` restores everything. The print rendering
(`printId`, the plain design) draws the still tree with neither SMIL nor sheet.

`<InlineIllustration svg figure parts>`: `figure?: boolean` selects the free-drawing path;
`parts?: Record<partId, { title?, documentation? }>` shows a part's card (its title and its
Markdown documentation, the node detail card's look) while it is hovered or stepped to with the
keyboard, and the announced label prefers the title. The card never takes focus. Motion plays
even when the drawing has no `data-part`. `attachIllustrationRuntime` gained two options for
this: `label(part)` (the announced label) and `onActive(part | null)` (the hovered or
keyboard-active part).
