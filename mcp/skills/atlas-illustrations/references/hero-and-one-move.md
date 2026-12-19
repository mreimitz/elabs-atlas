<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# The hero and its one move

- Every object figure has exactly one hero part, or one family of identical parts that each behave the same way. Choose it in the concept step and write it down before building.
- The hero is the part the message is about. Usually that is the control the user acts on, not the thing that responds. When the message is about the contents, the contents are the hero.
- The hero takes the single accent, the one emphasis the figure has. Everything else is plain.
- Its one move is what the real part does when it is used. If a part has no natural move, choose another hero or another object.
- Glass, openings and the middle of a ring stay the ground colour, so they read as clear.

What Atlas hosts: the move is written into the model as the hero's states, at most 4, and the state the move ends in is its click state (`on.click`); the preview draws it as the `click` frame ([writing a figure as a model](figure-model.md)). Name the move in the plan message and in the hero's part documentation too, so the hover card and the keyboard walk say it. Where the figure is drawn live, the hero answers the reader: hover shows its `on.hover` state, leaving returns it to rest, and a click plays the move on its clock (`tween` or `spring`), held for `hold` if you give one; a story step can set it too ([live figures and their hosts](live-figures.md)). Only the hero answers; every other part stays still. On the still (print, exports, a document embed) the hero stands at rest and `on.hover` gives it only Atlas's small hover lift.
