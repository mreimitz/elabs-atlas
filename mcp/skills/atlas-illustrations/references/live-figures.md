<!-- Canonical craft reference; works through hosted MCP alone, no repository checkout needed. -->

# Live figures and their hosts

An object figure saved as a figure model ([writing a figure as a model](figure-model.md)) is drawn live where a page can draw it: Atlas draws the model in the browser over its still. The model is still the only source. Nothing about the live view is written into the file, and no field below is new: the intro, the hero's states, `on` and `clock` you already wrote are what the live figure plays. A recipe build has no model, so it stays a still everywhere.

## Where it is live, and where it is a picture

| Host                                                                  | What the reader sees                                                                     |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The illustration on the canvas                                        | Live                                                                                     |
| A published page that shows it                                        | Live                                                                                     |
| A story's illustration scene, playing                                 | Live, and each step can set where it stands (below)                                      |
| A slide embed with `mode=live`, in Present                            | Live; without `mode=live` the slide shows the still                                      |
| A document embed                                                      | A picture: the still, or a frame of the figure at rest in a shader style                 |
| Print, a PDF, exported pictures, thumbnails and a story's still frame | A picture: the still, or for `dots`, `pencil` and `walls` a frame drawn at paper density |
| A browser without WebGL, or a model with findings                     | The still, which is the complete figure                                                  |

The still is always complete: the live figure only reveals what the still already shows, and the page shows the still until the live figure has drawn.

## What the live figure does

- **Intro.** The first time it is on screen it plays the model's `intro` once: `stack` (each part travels in along its `mounts.from`, rows spread in time, the hero last; the travel takes about 0.7 s), `draw` (the lines draw on, over about 0.5 s) or `none` (the finished figure at once). The assembly frames in the preview are this intro stopped at a quarter, a half and three quarters.
- **The hero answers.** Hover shows the hero's `on.hover` state (with no `on.hover` it stays at rest), leaving returns it to rest, and a click shows its `on.click` state. It moves on its `clock`: `tween` (a fixed 720 ms ease, the motion contract's hold step) or `spring` (a physical spring with no fixed length). A click with `hold` returns after that time to the hover state if the pointer is still there, else to rest; a click without `hold` stays until the pointer leaves. Only the hero (or its family) moves; every other part stays where the assembly put it.
- **Turn and zoom.** The reader may turn the figure by dragging, within limits: about 40 degrees either way round from the rest view and an elevation of 15 to 60 degrees. About 2 s after release it springs back to its rest view. Zoom is 0.8 to 2.5 times; in a scrolling page Ctrl and the wheel, or a pinch, zoom, and a double click resets turn and zoom.
- **Keyboard and touch.** The figure is one focus stop. The arrow keys walk the parts in model order and announce each part's title; the hero takes its hover state while the walk is on it, Enter or Space clicks it, and Escape ends the walk and returns the view to rest. Touch has no hover: a tap on a part clicks it.
- **Reduced motion.** When the reader asks for reduced motion there is no intro, every state is reached at once and the view does not spring back; turning and clicking still work.
- **Off screen** the figure stops drawing and resumes where it was.

None of this is set per figure: the limits, the intro's travel and the spring are Atlas's, not the file's. The only timing a model holds is a click's `hold`.

## Choosing intro, clock and hold

- `intro: stack` for a figure built from its assembly table: the reader sees it put together in the order the table gives. `draw` for a figure whose parts do not mount in a telling order. `none` when the figure must be whole at once, for example where it opens a page the reader came to act on.
- `clock: tween` for a part that slides, lifts or turns to a stop: a drawer, a lid, a key. `clock: spring` for a part that should settle with a little life: a lever, a flap, a switch. A hero family shares its clock.
- `hold` only when the click state should go back by itself (a button that springs back, a lid that closes): 400 to 1200 ms reads as a press; without `hold` the move stays until the pointer leaves.

## The host decides the style, and can drive the figure

- **Style.** The file's root `display` says how the figure is shown (`line`, `accent`, `dots`, `pencil` or `walls`; for `line` also `hero`: `accent-line` or `dark-line`); [writing a figure as a model](figure-model.md) says how to choose it. A document or slide embed may show the same file another way, without changing the file: `::diagram{ref=<illustration> figurestyle=dots}` or `figurehero=dark-line`. Another word, or either attribute on an embed that is not a figure model, is an error.
- **A story drives it.** In a story, a step (beat) of an illustration scene may take `figure`: `{ progress }` from 0 to 1 (the assembly, then the hero's move) and or `{ state: { part, name } }` (a hero part in one of its declared states; `name: null` is its rest pose). Through MCP this is the `story` operation `setSceneBeats` with `figure` on action `add`, or action `figure` with `beatId`. While a story drives it the figure plays nothing of its own. The story names parts and states the model already has; it never copies or changes the figure. A part or state the model does not declare is refused.
- **The page owns the words.** The figure draws no button, caption or text, and a click on the hero changes only the figure. Whatever the reader should read or do next belongs to the page beside it.

## What not to promise

- No free spin, a full turn or a view from behind: the turn stays inside its limits and springs back.
- No loop, autoplay or idle motion on screen: the intro plays once, and the hero moves only when the reader or a story step moves it.
- No sound, no text or numbers in the figure, and no motion in print, a PDF, a picture or a document embed.
- No timing of your own: the intro's travel, the tween and the spring are fixed; only `hold` is yours.
- A shader style (`dots`, `pencil`, `walls`) is not seen in the preview: its answer is the line still. Say in the report that the style was not checked by eye, unless you saw it on the page.

## Verifying the motion

The preview's named frames are the motion, stopped: `assembly-25`, `assembly-50` and `assembly-75` are the start, middle and end of the intro; `click` is the end of the hero's move. The reduced-motion frame is the still itself (no intro, every state settled). Check the move's start and end there; the motion between them is Atlas's and needs no frame of its own. If the reader will see it in a story, also check that every step's `figure` names a part and a state the model declares (the `story` verb `validate`, given the story's `documentId`, reports a misfit as `L-317`).
