# RS-32 design reference

The three screens of the design canvas "Atlas story view redesign", as their source markup:

- `story-page-reading.html`: the story page a reader sees (DG-363).
- `story-page-editing.html`: the same page in Edit, with a scene picked (DG-363).
- `playing-a-scene.html`: the player around a scene (DG-364).

They are a reference for structure, order, spacing, type sizes and which controls exist, not
code to copy. They do not run outside the design canvas (they load its runtime), their colours
are literal copies of the neutral pack's light theme, and their icons are stand-ins. Build the
screens from the brand-ui components and the theme tokens, in light and dark.

What the markup fixes:

- One screen: a header (eyebrow 12 px, title 32 px, description 16 px), the route picker, one
  primary action, the preview of the picked scene, then the storyline strip.
- The type ladder 32, 20, 16, 14, 13, 12 px and nothing else.
- The storyline strip: one column per scene (thumbnail, number on the chosen route, title), the
  chosen route's line under it, one comparison route under that, detours as dashed chips.
- Editing is the same page: dashed underlines mark text edited in place, the picked scene's
  inspector sits beside its preview with one filled action, and a single sentence with an action
  reports what a scene still needs.
- The player: one bar above the scene and one below; the next button names the next scene.

The script at the end of each file holds the sample story and how the numbers, lines and dots
follow from the chosen route.
