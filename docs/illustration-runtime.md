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

## Live figures (DG-474)

A live figure draws an `atlas-figure/1` model in the browser, over the still that the page already
shows (`src/illustration/live/`). The figure model is the only source; nothing about the figure is
stored for the live view. It is drawn by a bundled engine, called here "the reference engine",
which is loaded on demand with a dynamic import, so no entry chunk carries it
(`load.mjs`). Where it cannot start, the still stays.

Where it runs: a figure node on the canvas whose body is a figure model draws it live over its
still (`src/nodes/illustration/use-live-figure.ts`), and so does a published page that shows one:
its publish fetches the live code (`/viewer.live.json`) only when the page has a figure model, so a
page without one carries and downloads exactly what it did before. Print, exported pictures, a
story's still frame, the canvas's measurement cover and a feedback screenshot show the still,
never the live drawing. The production build ends with `scripts/check-live-build.mjs`: the app's
entry closure and the viewer template carry neither three nor the reference engine.

### Start and stop

The host calls `startLiveFigure(container, figure, options)` on the element that holds the still. It
returns at once `{ ready, retheme(tokens, theme), state(part, name), dispose() }`. `ready`
resolves to `"live"` once the figure is mounted, or to `"still"` when it fell back or was disposed
first. When the first frame is on screen the still is hidden (`data-live` goes from `live` to
`drawn`).

| Option                             | Meaning                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `tokens`, `theme`                  | The page's illustration tokens and `light` or `dark`; `retheme` changes them later                         |
| `hero`                             | The hero drawing                                                                                           |
| `name`                             | The container's accessible name (default: "Live figure. Arrow keys step through its parts.")               |
| `parts`                            | Titles by part id, for the announcement (else the humanised id)                                            |
| `still`                            | The still to hide once drawn (default: the container's first `svg`)                                        |
| `reducedMotion`                    | `true`: always reduced. Otherwise the page's media query decides and is followed                           |
| `intro`                            | A host's intro over the model's own (`stack`, `draw`, `none`)                                              |
| `action`, `onAction(action)`       | The page's hero action, told each time the hero reaches its click state. The figure draws no button for it |
| `onPart`, `onActive(partId\|null)` | Pointer events on parts; the part under the walk, the pointer or the last tap                              |
| `announce(text)`                   | Announces the walk (default: a polite live region inside the container)                                    |
| `onFallback(reason, detail)`       | Told once when the figure stays a still                                                                    |
| `load`, `createStage`              | For tests only                                                                                             |

`state(part, name)` puts the hero part in a state its model declares (`null`: rest); it returns
false when nothing moved. Two figures on one page share only the engine's one WebGL stage and
nothing else: turning one never moves the other. When the last figure goes, the stage is released.

### Intro

The intro is the host's `intro` when it names one, else the model's own, else `stack`. Under
reduced motion it is `none`.

- `stack`: each part travels in along its mounting row and settles, rows spread in time, the hero
  last. The travel takes the reference engine's fixed 700 ms. That is neither the timeline's 600 ms
  nor the motion contract's 720 ms tween, and no figure option changes it.
- `draw`: the lines draw on, starts spread over about 500 ms.
- `none`: the finished figure at once.

The figure is live from its first frame: turning works during the intro. The figure's own clock
starts the first time it is on screen, so its intro plays there, once.

### Hero

Hover selects the hero's hover state, leave returns it to rest, click selects its click state. Each
part with states moves on its own clock: `tween` (720 ms, `cubic-bezier(.32, .72, 0, 1)`, from the
weight it had) or `spring` (stiffness 100, damping 18). A click with `hold` (0 to 5000 ms) returns
after that time to the hover state if the pointer is still on the part, else to rest; a click
without `hold` stays until the pointer leaves. Only the hero (or its family of keys) has states;
the cursor is the only hint.

### Turning, zoom and return

- Turn by dragging. The view starts at azimuth 45 and elevation 30 degrees; the azimuth stays
  within 40 degrees of that (5 to 85) and the elevation within 15 to 60 degrees.
- About 2 s after the release the view springs back to rest.
- Zoom is 0.8 to 2.5 times, toward the pointer. In a scrolling page a plain wheel scrolls the page
  and does not zoom; Ctrl and the wheel, or a two-finger pinch, zoom. A double click resets turn
  and zoom.
- Under reduced motion the view stays where it is left, with no return, though the visitor may
  still turn and click.

### Reduced motion

The page's `prefers-reduced-motion` query (or the host's `reducedMotion`) is followed while it
changes. Intro and states settle at once. Because the engine reads the setting once, a change
mounts the figure again, with no intro.

### Keyboard and touch

The container is a focus stop (`tabindex=0`, `role="group"`). ArrowRight and ArrowDown step to the
next part, ArrowLeft and ArrowUp to the previous, wrapping at both ends; Home and End jump. Parts
are walked in model order, and each step announces the part's title. A hero part takes its hover
state while the walk is on it. Enter or Space clicks the hero part under the walk (once for a held
key). Escape ends the walk, puts the hero back to rest and the view back to its rest turn and zoom
on the spring. Keys with Alt, Ctrl or Meta are not the walk's, and leaving the figure ends the walk.

Touch has no hover: a tap on a part makes it the active part and clicks it; a tap beside every part
clears it. A pinch zooms and a drag turns, as above.

### Pause, fallback and dispose

- Frames are drawn only while something moves. The figure's clock stops while the container is off
  screen or the page is hidden, so an intro or a hold resumes where it was.
- Fallback to the still, with `onFallback` told the reason and `data-live` set to `still`:
  `no-webgl` (no WebGL on the page), `load-failed` (the engine did not load), `invalid-model`
  (the figure model has findings) or `engine-failed` (the engine could not start). The still is
  never removed, so a figure that cannot draw live looks as it did.
- `dispose()` takes back everything the runtime and the mount wrote (listeners, observers, the live
  region, the container's attributes, the canvas) and shows the still again.
