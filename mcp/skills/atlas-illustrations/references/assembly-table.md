<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# The assembly table

Work out the assembly per object from how that kind of thing is really put together, and write it as a table before building:

| Order | Part | Mounts on | Arrives from |
| ----- | ---- | --------- | ------------ |

1. Name the kind of object and its base: the part everything else is fixed to.
2. Give every other part the face it mounts on and that face's outward direction.
3. A part arrives only after the part it mounts on. Coaxial parts go innermost first; nested parts go outer frame first.
4. The hero comes last.

The table also gives the paint order and the mounting tree for the part documentation. It becomes the figure model one row to one part: the order is the order of `parts`, "Mounts on" is `mounts.on`, "Arrives from" is `mounts.from` (`up`, `front`, `side`, or an axis vector such as `[0, 0, -1]` for from below), and the hero is `hero` ([writing a figure as a model](figure-model.md)). The preview's assembly frames show the parts arriving in this order.

Starting patterns:

- A container: carcass, trays from the front, hinges from the side, lid from above.
- An instrument on a stand: foot, uprights, pivots along their axis, cradle, instrument, pointer.
- A front-facing device: body, top plate, front panels from the front, rings along their axis, top controls.
- A layered structure: courses bottom to top.
- A mechanism: frame, axles along their own axis, parts threaded onto them, the pointer last.

If the plan has a part arriving through another, or before what it mounts on, the plan is wrong. Fix the plan, not the build.
