---
type: "Research Note"
title: "Reference figures: whitepaper line art and isometric illustrations"
description: "What the owner's reference figures are made of: the five flat line-art diagrams of the organization whitepaper (RS-14) and five isometric design references looked at on 2026-10-18 (an interactive layer pile, isometric UI screens, an isometric SaaS hero diagram, a two-tone AI icon set, an exploded product stack), and the owner's style decisions."
tags: ["research", "RS-15", "sample"]
timestamp: "2026-10-18T12:20:00Z"
status: "final"
---

# Reference figures

## Flat line art (the whitepaper, RS-14)

The five figures of the whitepaper described in
[the RS-14 sample note](../../RS-14-document-designs/notes/2026-10-18-org-whitepaper-sample.md)
(pages 3, 4, 6, 7 and 13):

1. **Fragmented approach.** Three icon-and-label nodes under a caption; three datastores with
   circled letters A, B, C below; straight lines fanning out many to many.
2. **Centralized approach.** The same consumption row; an outlined box titled "Central data
   store" holding three icons; arrows converging into it and out of it.
3. **Federated approach.** A band "Consumption layer" with an icon; two cards "Data product
   team A/B", the second drawn as a stack of sheets; icon rows inside; arrows both ways.
4. **Data product anatomy.** A dark panel; a white hexagon hub with a grid of icons and a
   title; white input and output boxes with double-line arrows; dotted leader lines from the
   hub to labels around it.
5. **RAG delivery.** Dashed groups "Corporate Data" and "Data Fabric"; a ring of three segments
   (Ingest, Transform, Govern); a navy hexagon "Data product"; labelled arrows into grey and
   teal boxes; an icon for the LLM.

Common style: one grey ink, hairline strokes, green line icons, no fills except white cards and
the navy panel, labels in the body font.

## Isometric references (looked at in the browser, 2026-10-18)

1. **Interactive layer pile.** Five isometric slabs stacked with gaps; one lifted and tinted
   with a glyph on top; captions on leader lines; an accordion beside it lifts the matching
   layer on hover.
2. **Isometric UI screens.** Floating screens, cards, bars and a film strip in outline with a
   two-tone orange wash; decorative, no labels.
3. **SaaS hero diagram.** An isometric line-art diagram: dotted slabs labelled "Dental clinic",
   "OrthoAI", "Insurance company"; props on the slabs (a tooth, a document, a stack of discs);
   orthogonal connectors with arrows; a blue accent on white.
4. **AI icon set.** Eight two-tone spot illustrations (cubes, people, circuits, globes); an
   icon family, not diagrams.
5. **Exploded product stack.** A board, module layers and a cloud on top, exploded vertically;
   leader lines to dots; outline style with one blue accent.

References 1, 3 and 5 share one structure: slabs on an isometric grid, stacked or placed, with
members standing on them, labels on leaders, connectors between slabs and one emphasised
element. References 2 and 4 are artwork sets.

## Owner decisions (2026-10-18)

- Illustrations are stored assets (SVG), reusable in documents and in other diagrams, and
  hold properties to a limited degree; they are not written in diagram YAML.
- Both looks are needed: flat (2D) as in the whitepaper and isometric (3D-looking) as in the
  references.
- The look is Atlas's hairline design combined with the isometric references, purely the organization
  brand: grey ink as today, organization colours for accents only.
- Hover animations on the illustrations.
- An authoring skill teaches the LLM session that draws them the Atlas design standard, so
  the look is the same regardless of who builds them. A published isometric drawing skill
  with a parametric kit and audits was looked at as a baseline for the method; its solid
  four-tone style, its machine metaphors and its card framing are not wanted.
- The whitepaper figures and the isometric diagrams are compositions, not derived views: they
  belong to a free-layout illustration kind, not to the Visual lens of an architecture
  diagram (which aggregates flows and would lose the fan-out of figure 1).

# Citations

- [RS-14 sample note](../../RS-14-document-designs/notes/2026-10-18-org-whitepaper-sample.md) and [RS-14 gap analysis](../../RS-14-document-designs/outputs/2026-10-18-gap-analysis.md).
- The isometric references were looked at on Dribbble on 2026-10-18 (shots 27196534, 26038081, 27415818, 16654811, 27812074); they are not stored in the repository.
- Visual lens derivation: [derive-visual.ts](../../../../src/visual/derive-visual.ts), [aggregate-flows.ts](../../../../src/visual/aggregate-flows.ts).
