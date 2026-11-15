---
type: "Source Reference"
title: "Interactive premium workspace composition study"
description: "Offline HTML companion illustrating reader, editor, diagram, search and reference-picker composition at four widths and in two appearances; sample content only."
tags: ["research", "RS-24"]
timestamp: "2026-10-31T12:54:00Z"
status: "captured"
---

# Interactive premium workspace composition study

Open [the interactive HTML](./workspace-concept.html). It is self-contained, with the existing Source Sans 3 font embedded, and makes no network requests. All content is illustrative. It does not connect to the production workspace, save documents, or issue mutations.

The [detailed design specification](./design-specification.md) is authoritative where the study simplifies behavior.

## Review paths

1. Document editor → Laptop → Comments: preview yields to the comments panel while the editor keeps its space. Close comments to restore comparison.
2. Diagram workspace → Laptop → Source → Edit node (or right-click a node → Edit): the modal overlays the unchanged workspace. Change reference opens a child chooser; Cancel/Escape returns to the node form. Close the node form to recover the same Source and canvas arrangement.
3. Search → Phone: Public and Personal identities remain in the rows after the large preview disappears. Type an unmatched query for the empty state; Escape closes the sheet.
4. Reference picker → Phone → Continue: inspect the complete tall diagram in the configure step; Back preserves the query and chosen result.
5. Document reader → Explore diagram → Back to API reference: inspect the intended explicit return affordance.
6. Switch appearance on each surface to compare the proposed surface hierarchy.

## Deliberate limits

- The diagram is a simplified illustrative composition, not a change to the authored positions of the reviewed production diagram.
- Inputs outside search are read-only; insertion buttons explain the proposed action and write nothing.
- Reader pagination, stable production anchors, diagram camera transforms, live server search/ranking, saving, permission checks and export are specified in prose, not implemented here.
- Panel allocation and the phone reference-picker steps are demonstrated. Other compact layouts and all accessibility/performance claims require implementation verification.
- The study uses lightweight standalone HTML controls so it can be opened locally. Production must use the existing shared components and layer manager.

# Citations

- [Detailed specification](./design-specification.md).
- [Preserved live review](../sources/live-review.md).
- the organization font license (in the source repository).
