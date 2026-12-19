<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Object figures

An object figure is one object, drawn without words, that gives an idea a body. It sits beside words that already explain: a hero image, an empty state, a section opener, a slide. The figure does not explain; it stands for the message.

## Which family

Name the family and say why in one sentence, before anything else.

| Family             | Use it when                                                           | Carries words                                                                     |
| ------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Explanation        | The reader must understand a relationship: one to many, a loop, tiers | Yes: labels and leaders. Use the archetypes.                                      |
| Technical assembly | The reader must understand how a system is built or behaves           | Yes: part documentation, optional labels. Use the technical assemblies reference. |
| Object figure      | The figure stands beside words that already explain                   | No                                                                                |

The test that decides between the second and the third: if removing every word leaves the figure useless, it is an explanation or an assembly. If the page's own words do the explaining, it is an object figure. The new family does not replace the other two; an explanation brief still gets an archetype and its labels.

## The steps

1. Concept step and plan message: [selection and plan](selection-and-plan.md). Three concepts, one recommendation, no file yet.
2. Choose the object: [choosing the object](choosing-the-object.md).
3. Choose the hero and its one move: [the hero and its one move](hero-and-one-move.md).
4. Work out the assembly as a table: [the assembly table](assembly-table.md).
5. Write it as a figure model through MCP ([writing a figure as a model](figure-model.md)): validate, preview, then save. Atlas draws it in the line look ([the line look](line-look.md)). Keep within the restraint below, then verify.

## Restraint

The technical-assembly reference asks for mounted detail. An object figure asks for the opposite.

- 8 to 12 solids. Fewer reads as a placeholder; more reads as noise.
- Keep the parts that make the outline specific. A feature that changes the silhouette is worth more than one that sits inside it.
- Secondary detail is a flat mark in `ink-mark`, the faintest tone, or it is left out.
- No part smaller than about 4 % of the figure's width.
- Where parts repeat densely, one line in place of two: no crease on repeated parts (the line look's dense rule).
- The silhouette must be nameable at thumbnail size.
- No logos, products or people, in the figure or in its part titles.

## Verifying

Added to the finish step for an object figure:

- Stills in both themes at a small and a large width, plus 4x crops of every junction.
- `illustration_validate` answers no diagnostics for the model (a figure built in code: the audit reports zero findings under `atlas-line/1`), and the figure sits on its 5:4 plate. One hero. Near parts hide far ones with no line showing through a fill. Nothing outside the canvas.
- The preview's named frames: `assembly-25`, `assembly-50` and `assembly-75` show the assembly a quarter, half and three quarters of the way through (each part arrives after the part it mounts on, along its direction, without passing through another, the hero last); `click` shows the hero in its click state (the move reads as the real part's move, and nothing else moved). Name every frame listed in `omitted` as not checked.
- The reduced-motion frame is the still: check it as the figure a reader who asks for reduced motion sees first.
- A reviewer who sees only the figure names the object. If they cannot, the concept failed, not the drawing.

Atlas hosts object figures as models whose still it derives in the line look ([the line look](line-look.md)): ground-filled faces, one outline, the one accent hero, in the style the file's `display` names. Where a page can, Atlas draws the model live: it assembles once with its intro, the hero answers hover and click, and the reader may turn and zoom it within limits; print, exports and a document embed show the still ([live figures and their hosts](live-figures.md)). Say in the plan message how it appears and how the hero answers, and promise nothing that page does not do.
